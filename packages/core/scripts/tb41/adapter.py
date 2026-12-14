"""Host-side and in-container Loop agents for Harbor 0.28.0."""

import asyncio
import json
import os
import re
import shlex
import shutil
import signal
import subprocess
import tarfile
import urllib.request
from contextlib import suppress
from pathlib import Path

from harbor.agents.base import BaseAgent
from harbor.environments.base import BaseEnvironment, ExecResult
from harbor.environments.docker.docker import DockerEnvironment
from harbor.models.agent.context import AgentContext
from harbor.models.trial.paths import TrialPaths

CORE = Path(__file__).resolve().parents[2]
REPO_ROOT = Path(__file__).resolve().parents[4]
CLI_BUNDLE = REPO_ROOT / "apps" / "cli" / "dist" / "loop.mjs"
NODE_VERSION = os.environ.get("LOOP_CLI_NODE_VERSION", "v24.15.0")
NODE_CACHE_DIR = Path.home() / ".cache" / "n8n-loop" / "tb41"
OUTPUT_LIMIT = 16_000


def _check_container(container_id: str, logs_dir: Path) -> None:
    if not re.fullmatch(r"[0-9a-f]{64}", container_id):
        raise RuntimeError("Expected a single running Docker task container")
    result = subprocess.run(
        ["docker", "container", "inspect", container_id],
        capture_output=True,
        check=True,
        timeout=10,
    )
    (container,) = json.loads(result.stdout)
    host = container["HostConfig"]
    if (
        container["Id"] != container_id
        or container["State"]["Running"] is not True
        or host["NetworkMode"] != "none"
        or set(container["NetworkSettings"]["Networks"]) != {"none"}
        or host["Privileged"] is not False
        or host["PidMode"] != ""
        or host["IpcMode"] not in ("private", "none")
        or host["CapAdd"]
        or host["Devices"]
    ):
        raise RuntimeError("Expected an unprivileged Docker task with network_mode: none")

    # Harbor mounts three trial-specific directories. Never allow a mount just
    # because its destination looks safe: check its exact host source too.
    paths = TrialPaths(logs_dir.absolute().parent)
    allowed = {
        "/logs/agent": paths.agent_dir,
        "/logs/verifier": paths.verifier_dir,
        "/logs/artifacts": paths.host_artifact_path("main", "/logs/artifacts"),
    }
    for mount in container["Mounts"]:
        source = allowed.get(mount["Destination"])
        if (
            mount["Type"] != "bind"
            or source is None
            or not source.is_dir()
            or source.resolve() != source
            or mount["Source"] != str(source)
        ):
            raise RuntimeError("Unexpected Docker task mount")


def _output(result: ExecResult) -> str:
    text = "\n".join(s for s in (result.stdout, result.stderr) if s)
    suffix = f"\n[exit {result.return_code}]"
    if len(text) + len(suffix) > OUTPUT_LIMIT:
        suffix = "\n[truncated]" + suffix
    return text[: OUTPUT_LIMIT - len(suffix)] + suffix


def _normalize_node_arch(uname_m: str) -> str:
    arch = uname_m.strip().lower()
    if arch in ("x86_64", "amd64"):
        return "x64"
    if arch in ("aarch64", "arm64"):
        return "arm64"
    raise RuntimeError(f"Unsupported container architecture for Node 24: {uname_m!r}")


def _ensure_cached_linux_node(arch: str) -> Path:
    override = os.environ.get("LOOP_CLI_NODE_BIN")
    if override:
        path = Path(override)
        if not path.is_file():
            raise RuntimeError(f"LOOP_CLI_NODE_BIN not found: {path}")
        return path

    NODE_CACHE_DIR.mkdir(parents=True, exist_ok=True)
    name = f"node-{NODE_VERSION}-linux-{arch}"
    binary = NODE_CACHE_DIR / name / "bin" / "node"
    if binary.is_file():
        return binary

    tarball = NODE_CACHE_DIR / f"{name}.tar.xz"
    url = f"https://nodejs.org/dist/{NODE_VERSION}/{name}.tar.xz"
    tmp_tar = tarball.with_suffix(".tar.xz.tmp")
    urllib.request.urlretrieve(url, tmp_tar)
    tmp_tar.replace(tarball)

    extract_dir = NODE_CACHE_DIR / f".{name}.extract"
    if extract_dir.exists():
        shutil.rmtree(extract_dir)
    extract_dir.mkdir(parents=True, exist_ok=True)
    with tarfile.open(tarball, "r:xz") as tf:
        member = tf.getmember(f"{name}/bin/node")
        tf.extract(member, extract_dir)
    extracted_node = extract_dir / name / "bin" / "node"
    binary.parent.mkdir(parents=True, exist_ok=True)
    extracted_node.replace(binary)
    binary.chmod(0o755)
    shutil.rmtree(extract_dir, ignore_errors=True)
    with suppress(OSError):
        tarball.unlink()
    return binary


class LoopAgent(BaseAgent):
    @staticmethod
    def name() -> str:
        return "loop"

    def version(self) -> str:
        return "1"

    async def _check_isolation(self, environment: BaseEnvironment) -> None:
        if type(environment) is not DockerEnvironment:
            raise RuntimeError("Loop requires Harbor's Docker environment")
        # Use Harbor's own project and Compose files, exactly as exec() does.
        ps = await environment._run_docker_compose_command(
            ["ps", "-q"], timeout_sec=10
        )
        await asyncio.to_thread(_check_container, (ps.stdout or "").strip(), self.logs_dir)

    async def setup(self, environment: BaseEnvironment) -> None:
        await self._check_isolation(environment)

    async def run(
        self, instruction: str, environment: BaseEnvironment, context: AgentContext
    ) -> None:
        await self._check_isolation(environment)
        proc = await asyncio.create_subprocess_exec(
            "pnpm", "exec", "tsx", "scripts/tb41/loop.ts",
            cwd=CORE,
            stdin=asyncio.subprocess.PIPE,
            stdout=asyncio.subprocess.PIPE,
            start_new_session=True,
        )
        try:
            assert proc.stdin and proc.stdout
            reply = {"instruction": instruction}
            while True:
                proc.stdin.write((json.dumps(reply) + "\n").encode())
                await proc.stdin.drain()
                line = await proc.stdout.readline()
                if not line:
                    raise RuntimeError("Loop exited without a done message")
                message = json.loads(line)
                if not isinstance(message, dict):
                    raise ValueError("Invalid Loop message")
                if message.get("done") is True and len(message) == 1:
                    proc.stdin.close()
                    if await asyncio.wait_for(proc.wait(), timeout=5):
                        raise RuntimeError("Loop failed during shutdown")
                    return
                command = message.get("command")
                if not isinstance(command, str) or len(message) != 1:
                    raise ValueError("Expected a single Loop command")
                await self._check_isolation(environment)
                try:
                    result = await environment.exec(command=command, timeout_sec=120)
                except RuntimeError as exc:
                    if str(exc) != "Command timed out after 120 seconds":
                        raise
                    reply = {"output": "Command timed out after 120 seconds. It may still be running; check its state before retrying."}
                else:
                    reply = {"output": _output(result)}
        except BaseException:
            # Harbor cancels run() on trial timeout. pnpm spawns tsx and Node,
            # so terminating only the direct child would leak the model loop.
            with suppress(ProcessLookupError):
                os.killpg(proc.pid, signal.SIGKILL)
            await proc.communicate()
            raise


class LoopCliAgent(BaseAgent):
    """In-container n8n Loop CLI agent talking to a host-side metered Vertex proxy."""

    @staticmethod
    def name() -> str:
        return "loop-cli"

    def version(self) -> str:
        return "1"

    async def setup(self, environment: BaseEnvironment) -> None:
        if not CLI_BUNDLE.is_file():
            raise RuntimeError(
                f"Missing CLI bundle at {CLI_BUNDLE}. Run: pnpm --filter @n8n-loop/cli build"
            )

        uname = await environment.exec(command="uname -m", timeout_sec=15)
        if uname.return_code != 0 or not uname.stdout:
            raise RuntimeError(f"Failed to detect container arch: {uname.stderr}")
        arch = _normalize_node_arch(uname.stdout)
        node_bin = await asyncio.to_thread(_ensure_cached_linux_node, arch)

        mkdir = await environment.exec(command="mkdir -p /opt/loop", timeout_sec=15)
        if mkdir.return_code != 0:
            raise RuntimeError(f"Failed to create /opt/loop: {mkdir.stderr}")

        await environment.upload_file(source_path=node_bin, target_path="/opt/loop/node")
        await environment.upload_file(
            source_path=CLI_BUNDLE, target_path="/opt/loop/loop.mjs"
        )
        chmod = await environment.exec(
            command="chmod +x /opt/loop/node /opt/loop/loop.mjs", timeout_sec=15
        )
        if chmod.return_code != 0:
            raise RuntimeError(f"Failed to chmod /opt/loop binaries: {chmod.stderr}")

    async def run(
        self, instruction: str, environment: BaseEnvironment, context: AgentContext
    ) -> None:
        proxy = await asyncio.create_subprocess_exec(
            "pnpm",
            "exec",
            "tsx",
            "scripts/tb41/vertex-proxy.ts",
            "--host",
            "0.0.0.0",
            "--port",
            "0",
            cwd=CORE,
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.PIPE,
            start_new_session=True,
        )
        try:
            assert proxy.stdout
            ready_line = await asyncio.wait_for(proxy.stdout.readline(), timeout=30)
            if not ready_line:
                err = await proxy.stderr.read() if proxy.stderr else b""
                raise RuntimeError(
                    f"Vertex proxy exited before ready: {err.decode(errors='replace')}"
                )
            info = json.loads(ready_line)
            port = int(info["port"])
            base_url = f"http://host.docker.internal:{port}"

            model = os.environ.get("LOOP_CLI_MODEL", "vertex/claude-opus-5-5")
            effort = os.environ.get("LOOP_CLI_EFFORT", "max")
            memory_model = os.environ.get(
                "LOOP_CLI_MEMORY_MODEL", "vertex/claude-haiku-5-5"
            )

            script_mode_flag = (
                "--no-script-mode"
                if os.environ.get("LOOP_CLI_SCRIPT_MODE", "1").lower() in ("0", "false", "no", "off")
                else "--script-mode"
            )

            cmd = " ".join(
                [
                    "/opt/loop/node",
                    "/opt/loop/loop.mjs",
                    "-p",
                    shlex.quote(instruction),
                    "--model",
                    shlex.quote(model),
                    "--effort",
                    shlex.quote(effort),
                    "--memory-model",
                    shlex.quote(memory_model),
                    script_mode_flag,
                    "--output",
                    "stream-json",
                    "--no-session-persistence",
                    "--base-url",
                    shlex.quote(base_url),
                ]
            )

            result = await environment.exec(command=cmd)
            self.logs_dir.mkdir(parents=True, exist_ok=True)
            (self.logs_dir / "loop-cli.jsonl").write_text(
                result.stdout or "", encoding="utf-8"
            )
            if result.stderr:
                (self.logs_dir / "loop-cli.stderr.log").write_text(
                    result.stderr, encoding="utf-8"
                )
            if result.return_code != 0:
                detail = (result.stderr or "").strip() or (result.stdout or "")[-500:].strip()
                raise RuntimeError(
                    f"loop-cli exited with status {result.return_code}: {detail[:500]}"
                )
        finally:
            with suppress(ProcessLookupError):
                os.killpg(proxy.pid, signal.SIGTERM)
            try:
                await asyncio.wait_for(proxy.wait(), timeout=5)
            except asyncio.TimeoutError:
                with suppress(ProcessLookupError):
                    os.killpg(proxy.pid, signal.SIGKILL)
                await proxy.communicate()

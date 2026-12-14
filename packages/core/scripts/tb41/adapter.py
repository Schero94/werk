"""Host-side Loop agent for Harbor 0.28.0; only task commands cross into Docker."""

import asyncio
import json
import os
import re
import signal
import subprocess
from contextlib import suppress
from pathlib import Path

from harbor.agents.base import BaseAgent
from harbor.environments.base import BaseEnvironment, ExecResult
from harbor.environments.docker.docker import DockerEnvironment
from harbor.models.agent.context import AgentContext
from harbor.models.trial.paths import TrialPaths

CORE = Path(__file__).resolve().parents[2]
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

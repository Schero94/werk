/** Model API keys (ANTHROPIC_API_KEY, OPENAI_API_KEY, …) are for Rokura, not for the commands the agent runs. */
const MODEL_KEY = /_API_KEY$/i;

export function commandEnv(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  return Object.fromEntries(
    Object.entries(env).filter(([name]) => !MODEL_KEY.test(name)),
  );
}

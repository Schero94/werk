# Verify

Another agent checks every proof from a clean start and agrees or not.

- A fresh subagent reruns every proof from a clean start and must agree before the PR.
- Use a runner subagent (it can run commands and the app); explore only reads.
- Anything it could not run stops the step unless the user waived it.

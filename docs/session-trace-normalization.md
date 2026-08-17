# Normalizing coding-session traces for training

## Short answer

Yes. Research systems generally keep a rich, lossless trace for reproducibility and debugging, then derive a smaller, versioned representation suited to a particular trainer. There is no single coding-agent interchange standard, but two representations recur:

1. an **episode/trajectory** containing ordered steps or events; and
2. a **trainer-specific projection**, such as chat messages, prompt/completion pairs, preferences, or RL transitions.

## Evidence from primary sources

- [SWE-agent trajectories](https://github.com/SWE-agent/SWE-agent/blob/main/docs/usage/trajectories.md) are JSON records of `(thought, action, observation)` turns. They also retain the exact `query` shown to the model, extracted environment state, configuration, and logs. This is an example of preserving a rich source trajectory rather than immediately flattening it into training text.
- [RLDS](https://github.com/google-research/rlds#dataset-format) uses a generic hierarchy of datasets → episodes → steps. Steps carry boundary flags and may contain `observation`, `action`, `reward`, `discount`, terminal state, and extra metadata. RLDS explicitly recommends lossless recording.
- [Minari](https://minari.farama.org/main/api/minari_dataset/episode_data/) similarly exposes each episode as aligned observations, actions, rewards, terminations, truncations, and infos.
- [Microsoft Agent Lightning](https://www.microsoft.com/en-us/research/project/agent-lightning/) collects agent-native traces separately, converts them into standard `(state_t, action_t, reward_t, state_t+1)` transitions, and then aggregates those into trainer-ready structures.
- [Hugging Face TRL](https://huggingface.co/docs/trl/en/dataset_formats) expects data shaped for the training objective: language-modeling `messages`, prompt/completion, preference (`prompt`, `chosen`, `rejected`), prompt-only RL input, or stepwise supervision. Its tool-calling conversational format preserves assistant `tool_calls`, tool-result messages, and a `tools` JSON-schema column.

## Recommended architecture for sesh

Treat the consolidated `.jsonl` as a **canonical corpus**, not as the final input format of one RL library. Use one complete session per line:

```json
{
  "schema_version": "sesh.session.v1",
  "session_id": "...",
  "source": {"path": "...", "format": "...", "version": "...", "sha256": "...", "raw": "..."},
  "task": {"prompt": "...", "repo": "...", "revision": "..."},
  "events": [
    {"kind": "user", "content": "..."},
    {"kind": "assistant", "content": "...", "source_id": "...", "parent_id": "..."},
    {"kind": "tool_call", "id": "...", "name": "bash", "arguments": {}},
    {"kind": "tool_result", "call_id": "...", "content": "...", "exit_code": 0}
  ],
  "outcome": {"status": "completed", "reward": null},
  "metadata": {"started_at": "...", "model": "..."}
}
```

Then create explicit adapters:

- **SFT / imitation:** canonical events → `messages` plus tool schemas; mask user and tool-result tokens if only assistant behavior should be learned.
- **Outcome-based RL (for example GRPO):** initial task/environment → prompt, model rollout → completion, evaluator result → scalar reward.
- **Offline step-based RL:** each decision point → `(state, action, reward, next_state, terminated/truncated)`. For an agent, `state` is usually the model-visible history plus relevant environment state—not merely the previous terminal output.
- **Preference learning:** pair comparable trajectories or responses as `prompt`, `chosen`, and `rejected` after scoring or human annotation.

## What not to discard during ingestion

Preserve these even if an initial trainer does not consume them:

- exact event ordering and tool-call/result IDs;
- the exact model-visible prompt/history;
- tool definitions and arguments as structured JSON;
- terminal versus truncated/aborted status;
- model, agent, schema, repository, and environment versions;
- timestamps, token usage, evaluator outputs, and reward provenance;
- a source path/hash and an `extras` or raw payload escape hatch.

Avoid converting everything directly to plain text or one vendor's chat template. Chat templates and training objectives change; a canonical event stream can be projected later without rereading fragile source files.

## Design implication

The first button can safely mean **“build/update the canonical session corpus”**. Training exports should be separate commands or buttons because SFT, preference learning, and RL require materially different examples and filtering policies.

Sesh currently normalizes Pi, Claude, Codex, Cursor, and OpenCode traces. Agent support is defined centrally so synchronization, browsing, inspection, and normalization cannot drift independently.

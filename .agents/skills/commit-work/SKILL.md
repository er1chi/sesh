---
name: commit-work
description: skill that lays out agent flow when user prompts result in generating code
---

# Implement Skill

Skill laying out course of action for model to take when generating code.

## When to Use

Use this reference when user prompts ask for you to generate code within the codebase. If you are creating some one-off test, than this can be ignored.

## Critical Rules

If any git hooks fail for any reason you MUST address these failures by addressing/fixing the underlying issues. You cannot, for any reason, force a commit/push or run --no-verify to get around it.

## How to Use

Whenever prompted with "implement" or "go" or generally asked to generate code in the codebase, if in the main or master branch you should first ask the user whether this work should go in a separate branch or not.

Once you are done implementing, you should commit your work with a concise, but as accurate as possible commit message and description only if necessary.

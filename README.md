# Pipeliner Bash

Adds the `bash` step to [Pipeliner](https://github.com/matrixlord/pi-pipeliner), the pi extension that runs multi-step LLM workflows. It runs a shell command or script, and later steps can use the output.

## Install

Install [Pipeliner](https://github.com/matrixlord/pi-pipeliner) first, then this extension:

```bash
pi install npm:pi-pipeliner-bash
```

Or from GitHub:

```bash
git clone https://github.com/matrixlord/pi-pipeliner-bash ~/.pi/agent/extensions/pipeliner-bash
```

To install it for one project only, run `pi install -l npm:pi-pipeliner-bash` in the project, or clone it to `.pi/extensions/pipeliner-bash` there.

## Quick start

Run the tests, then let a model fix what failed. Save this as `.pi/pipelines/test.json` in your project, write `.pi/prompts/fix.md`, and run `/pipe test`:

```json
[
    { "id": "test", "type": "bash", "command": "npm", "args": ["test"], "timeout": 300 },
    { "id": "fix", "type": "prompt", "path": "fix.md", "append": ["{test:output}"] }
]
```

## How to

### Run a script

Put `check.sh` in the project's `.pi/scripts/`, or in `~/.pi/scripts/` to use it in every project. Make it executable with `chmod +x`. A `.py`, `.js` or `.ts` script also needs a first line that names its program, for example `#!/usr/bin/env python3`.

```json
{ "id": "check", "type": "bash", "command": "check.sh", "args": ["src"] }
```

### React to a failed command

A failed command does not stop the pipeline. Print a text that tells the next step what happened, and skip that step when all is well:

```json
[
    { "id": "test", "type": "bash", "command": "npm test && echo ALL PASSED" },
    {
        "id": "fix",
        "type": "prompt",
        "path": "fix.md",
        "append": ["{test:output}"],
        "input": "{test:output}",
        "inputEscapeCondition": "ALL PASSED"
    }
]
```

## Reference

| Field | Required | Description |
|-------|----------|-------------|
| `command` | yes | Shell command or script file |
| `args` | no | Array of texts added after the command, separated by spaces. Write numbers as texts too: `["5"]` |
| `timeout` | no | Whole seconds before the step ends and its shell is stopped. Default `120`. Values above `2147483`, about 25 days, count as `2147483` |

Every step also accepts the [fields for every step](https://github.com/matrixlord/pi-pipeliner#fields-for-every-step): `async`, `persistOnFailure`, `input` and `inputEscapeCondition`.

**Command and script files**
- The command runs in the project folder, with `/bin/sh` and not Bash. Put commands that need Bash syntax, such as `<(...)`, in a script that starts with `#!/bin/bash`
- `input` is not passed to the command, and a command that reads stdin waits until the timeout
- A program started in the background with `&` keeps the step waiting until it ends or the timeout. To avoid this, start it in a script and send its output away: `my-server > /dev/null 2>&1 &`
- A command that ends in `.sh`, `.py`, `.js` or `.ts`, or contains a `/` and does not start with `{`, is taken as a script file. It must exist in `.pi/scripts/` of the project, in `~/.pi/scripts/`, or at the absolute path you give. Its path cannot contain variables. `{project:path}/tools/run` starts with `{`, so it runs as a normal command
- An argument that ends in one of these, or contains a `/` and does not start with `{`, is changed to an absolute path in the project folder: `src/a.txt` becomes `<project>/src/a.txt`, and `src/` becomes `<project>/src/`. This also changes URLs, options such as `--out=src/a`, and text from a variable that contains a `/`. Write URLs and such options inside a script
- Script files do not work when their full path contains a space. In a path argument, escape the space: `"src/my\\ file.txt"`. Relative path arguments do not work when the path of the project folder contains a space

**Variables**
- `command` and `args` can contain [variables](https://github.com/matrixlord/pi-pipeliner#variables). A misspelled variable or a reference to a step that does not exist is an error in `args`, but gives an empty text in `command`
- Any `{...}` with a `:` inside is read as a variable, also shell text such as `${NAME:-default}`. Write such commands in a script
- The shell gets the command and the arguments joined with spaces, without quotes around them. Text from a variable can therefore run as a command. For a model's answer or the user's text, use the [`python`](https://github.com/matrixlord/pi-pipeliner-python) step, which passes arguments unchanged

**Output**
- `{stepId:output}` is what the command printed: first stdout, then stderr. Only the first 50 million characters of both together are kept and logged, and the command keeps running
- A command that fails or reaches the timeout does not stop the pipeline. After a timeout, the output is what was printed until then, and programs that the command started, such as the tests behind `npm test`, can keep running
- When you [stop the pipeline](https://github.com/matrixlord/pi-pipeliner#stop-a-pipeline) (Pipeliner 0.1.5 or later), the command and the programs it started end. A program whose shell has already ended keeps running, unless it still prints to the step
- When you quit pi, the shell of a running step is stopped. Programs that the command started can keep running
- If the command cannot be started, for example because a variable put a NUL character in it, the pipeline also continues and the output is the error message
- A very long command stops the pipeline with the error `spawn E2BIG`. The limit depends on your system, about 1 MB with all arguments on macOS. Let the steps exchange large texts through a file
- For a step outside a loop, the final report shows the command (for a script file, its full path) and the arguments, with variables not filled in, the exit code and the length of the output. If a signal ends the last program of the command, for example in a crash, the exit code is `0` or 128 plus the signal number, such as `137`, depending on the shell and how the command is written. `/pipe --debug` logs the filled-in command and the full output of every step

## Run the tests

The tests run in a git clone, not from the npm install, and need Pipeliner cloned next to it in a folder named `pipeliner`:

```bash
git clone https://github.com/matrixlord/pi-pipeliner pipeliner
git clone https://github.com/matrixlord/pi-pipeliner-bash pipeliner-bash
bash pipeliner-bash/run-tests.sh
```

# pipeliner-bash

Executor plugin for the [pipeliner](https://github.com/matrixlord/pi-pipeliner) extension. Adds the `bash` step type, which runs a shell command or script. The step reference (fields, defaults, validation) is documented in the pipeliner README, section "Bash Step (plugin)"; the plugin mechanism itself in its section "Executor Plugins".

## Install

```bash
pi install npm:pi-pipeliner
pi install npm:pi-pipeliner-bash
```

Or put it in `~/.pi/extensions/pipeliner-bash/`. Pipeliner autoloads every `pi-pipeliner-*` package installed with `pi install` and every `pipeliner-*` directory from `~/.pi/extensions` and `{project-root}/.pi/extensions` on each `/pipe` run; no registration needed.

## Tests

```bash
bash ~/.pi/extensions/pipeliner-bash/run-tests.sh
```

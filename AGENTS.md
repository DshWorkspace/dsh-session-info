# DSH 插件开发

## 本地插件安装与更新

- 在 WSL / Linux 安装单个本地 `.tgz` 或 `.tar.gz` 前，按目标 `DSH_HOME` 和 Profile 检查 Reinstall 包装入口 `${DSH_HOME:-$HOME/.dsh}/profiles/<profile>/dsh-plugin-reinstall/bin/dsh`。若可执行，优先用它的绝对路径替换 `dsh plugin --profile <profile> add <归档>` 开头的 `dsh`，无需改 PATH。
- 包装入口可在对应 DSH Web 在线时更新组合包内的同名组件，版本号可以不变。每次只传一个归档，可带 `--offline` 和 `--ignore-scripts`。独立插件和整包仍交给原生 dsh 处理。
- 若入口不存在，独立插件和整包可用原生 dsh。更新内嵌组件时请先核对「本地插件重装」的「命令行组件更新」开关。更新失败或结果不明时先核对安装状态，不自动改用原生命令重装。`DSH_REINSTALL_ALLOW_CONFLICT` 用于新增重复来源，未经用户明确要求不得使用。

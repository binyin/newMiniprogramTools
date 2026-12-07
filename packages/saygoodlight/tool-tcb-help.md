1. 最小化修改。默认只用代码更新。
- **代码更新**：`tcb fn code update <name>`
- **环境变量更新**：`tcb fn config update <name> --env KEY=value`
2. 过内置的 cloudbase-mcp 协议让 OpenCode 和腾讯云直连
3. tcb --help
CloudBase CLI 3.0.4

  命令
    ai             -- [cmd]                      开启 AI 原生开发
    deploy            [serviceName]              部署云应用到云端
    login             [options]                  登录腾讯云账号
    logout                                       登出腾讯云账号
    env               [cmd]                      环境管理操作
    fn                [cmd]                      操作函数
    app               [cmd]                      云应用管理操作
    hosting           [cmd]                      静态托管资源管理操作
    storage           [cmd]                      云存储资源管理操作
    cloudrun          [cmd]                      云托管服务管理操作
    config            [cmd]                      配置文件管理操作
    db                [cmd]                      数据库管理操作
    agent             [cmd]                      Agent 管理操作
    logs              [cmd]                      日志管理操作
    docs              [cmd]                      云开发文档检索操作
    api               [cmd]                      通用腾讯云 API 调用操作
    secrets           [cmd]                      临时密钥管理操作
    user              [cmd]                      用户管理操作
    permission        [cmd]                      资源权限管理操作
    role              [cmd]                      角色管理操作
    cors              [cmd]                      安全域名（跨域）配置
    routes            [cmd]                      HTTP 访问路由管理配置
    domains           [cmd]                      自定义域名配置

  选项

    --verbose                                  打印出内部运行信息
    -e, --env-id <envId>                       云开发环境 ID
    -r, --region <region>                      指定环境地域
    --mode <mode>                              指定加载 env 文件的环境
    --config-file <path>                       指定配置文件路径
    -v, --version                              输出当前版本
    -h, --help                                 查看命令帮助信息 


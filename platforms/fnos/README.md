# 狂飙街斗 · fnOS 发行版

应用标识为 `com.kizai.road-riot-online`，适用于 x86_64。

飞牛的打包文件、启动方式和商店材料都在此目录。网页、WASM 规则、游戏服务器和数据库表继续使用仓库中的公共实现。后续可在 `platforms/` 下添加其他平台，不需要复制游戏源码。

## 安装

1. 在 x86_64 飞牛上启用 Docker，确认 13140 端口空闲，设备能获取 Docker Hub 官方镜像。用应用中心「手动安装」选择 FPK。
2. 安装成功后直接点击「打开」，或访问 `http://192.168.1.10:13140/play/`（替换为实际 NAS 地址）。无需填写 NAS 地址、数据库连接或第三方登录参数。应用在首次安装时生成独立随机密码并自动连接 PostgreSQL 和 Redis，升级时复用原凭据和数据。
3. 点「登录 / 注册」再点「没有账号？注册车手」，填写邮箱和密码。可跳过昵称，无需收取邮件。注册后直接进入游戏。请使用独立密码，应用暂不支持找回密码。
4. 开发者可从构建机运行 `platforms/fnos/verify.sh 192.168.1.10` 对比签名包与实际首页并检查数据库。第二个参数可指定其他 FPK 路径。

如果飞牛提示「创建 docker compose 项目失败」，先查看安装弹窗详情。若停在 Pulling 或 Downloading，可在 Docker 的「本地镜像 → 添加镜像 → 从 URL 添加」中分别输入 `alpine:3.22`、`redis:7-alpine`、`postgres:17-alpine`。确认三个标签都已下载，再重试安装 FPK。无需手动运行这些镜像，也无需停掉其他项目。

## 手机游玩

手机连接同一局域网，在支持 WebGL 2 的浏览器打开 `http://NAS地址:13140/play/`。点一次加速保持油门，左手滑动换向，右手可同时刹车或出招。摔倒时按住扶车键。比赛菜单可切换手动油门和四键布局。详见[手机触控](../../README.md#手机触控)。

## 通过自己的域名邀请朋友

把域名指向能访问 NAS 的 HTTPS 反向代理，为该域名配置证书。将整个站点转发到 NAS 的 13140 端口，开启 WebSocket，游戏链接为 `https://play.example.com/play/`。同一台 NAS 可同时用局域网地址和多个域名登录，无需修改 FPK 或重启。不同主机名使用各自的登录会话，车库与战绩共用。

以 Nginx 为例，在游戏域名现有的 HTTPS server 中配置以下内容，替换 NAS 地址。代理应保留浏览器的 Origin 和 Sec-Fetch-Site。若出现 403，检查 Host 是否带有浏览器访问的非默认端口，确认没有改写 Origin。

```nginx
location / {
    proxy_pass http://192.168.1.10:13140;
    proxy_http_version 1.1;
    proxy_set_header Host $http_host;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_set_header Upgrade $http_upgrade;
    proxy_set_header Connection "upgrade";
}
```

所有能访问游戏的人都可以注册、单机游玩和查看公开榜单。只想邀请好友时，建议在反向代理或私有网络限制访问。外网请使用 HTTPS，避免把 13140 明文端口、数据库或 NAS 管理界面映射到公网。

## 构建

从仓库根目录运行。需要 Node 24、npm、Rust、[fnpack](https://developer.fnnas.com/docs/cli/fnpack/) 1.3.4 和 x86_64 MUSL C 编译器。macOS 交叉编译可用 Zig 0.14.1，非 PATH 位置可用 ZIG 和 FNPACK 指定绝对路径。

```bash
rustup target add wasm32-unknown-unknown x86_64-unknown-linux-musl
npm ci
npm test
platforms/fnos/build.sh debug
```

如新版 npm 因锁文件中的镜像地址报 EALLOWREMOTE，可在空临时目录复制 package.json 和 package-lock.json，仅将锁文件副本中的 registry.npmmirror.com 替换为 registry.npmjs.org，再运行 npm ci 并把生成的 node_modules 放到项目根目录。保留原锁文件和所有完整性校验。

`package/` 是模板。构建脚本用白名单组装临时目录，补齐入口图标和生命周期钩子，将构建结果放入 `out/`。调试包名含 unsigned，只供本地手动测试。请勿将证书或密钥放入项目。正式构建可使用已导入 fnpack 的证书，或显式指定两个文件。

```bash
FN_KEY=/absolute/path/developer.key FN_CERT=/absolute/path/developer.crt platforms/fnos/build.sh release
```

签名失败时不会自动降级。核对产物名和 SHA-256，测试最终签名包后再提交。版本号与开发者展示信息在 `package/manifest`。飞牛版对外使用 13140，与原项目 3140 端口分开。更改宿主机端口时需同步 UI、脚本默认值和审核说明。Compose 读取 TRIM_SERVICE_PORT，容器内仍监听 3140。

## 运行和数据

fnOS 通过 docker-project 管理三个容器，共用一个项目专属的 Docker 桥接网络。安装时需要 Docker 有一个可用子网。仅 game 发布端口，程序和静态资源只读挂载。postgres 和 redis 不映射宿主机端口。三个服务使用应用 UID 和 GID。首次安装生成随机密码，后续启动保留。Redis 不存档，重启后可能需要重新登录。重启游戏会中断正在进行的比赛。

升级或卸载前先停服，备份应用私有目录 `TRIM_PKGVAR` 下的 postgres 和 private，恢复时两者必须匹配并保留权限。不要将 private 放入共享目录。卸载时的数据保留取决于系统的清理选项。升级 PostgreSQL 大版本需要先做数据库迁移。

## 验证 HTTPS 和联机

在本地隔离测试环境启动同一版本的容器后执行 `BASE_URL=http://127.0.0.1:13140 node platforms/fnos/test-domain.mjs`，需要 Node、OpenSSL 和 Chrome。脚本在回环地址启动临时 HTTPS 代理，使用浏览器内的测试域名验证注册、会话恢复、退出、重登和 WSS 创建房间，并检查跨站拒绝。脚本会在测试库中创建账号。

## 提交

- [签名和证书申请](https://developer.fnnas.com/docs/quick-started/app-signing/)只上传 CSR，私钥保留在本机。
- 在目标 NAS 验证首次安装、启停、多地址访问、账号持久化和升级卸载。使用独立测试环境，浏览器和 smoke 脚本会创建测试账号和记录。
- 在[开发者中心](https://developer.fnnas.com/console)按[上架流程](https://developer.fnnas.com/docs/quick-started/publish-application/)上传 signed 包。图标位于 package，实机浏览器截图位于 store/screenshots，审核说明见 [review.md](store/review.md)。审核通过后还需发布上线。

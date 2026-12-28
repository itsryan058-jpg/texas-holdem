# 寒人德州 — V3.1.0

## 本次更新

- iPhone 横屏聊天区恢复快捷消息栏；窄屏下快捷消息横向滚动，不再隐藏。
- 玩家座位大幅精简，只显示进房间昵称与筹码；本人和当前行动玩家仍以边框高亮区分。
- 移除虚拟发牌员及其图片素材。
- 重做本地合成音效：洗牌/发牌声、纸牌落桌声、筹码碰撞入池声、弃牌声、轻敲过牌声，以及摊牌后筹码归赢家的派奖声。保留音量和静音控制。
- 管理员账号固定为 `寒人德州`，初始密码为 `wobudubo`。只有管理员通过密码验证后可以创建牌桌；普通玩家使用昵称和房间号加入。管理员重连时仍需通过密码验证。
- 房间内新增邀请链接按钮。链接会自动带上房间号；好友打开后填写昵称即可加入。

## 管理员登录

创建牌桌时，系统使用管理员账号 `寒人德州`，输入初始密码 `wobudubo`。加入已有房间的玩家不需要管理员密码。

**上线前安全建议：** 在 Render 服务的 Environment 中设置 `ADMIN_PASSWORD` 为你自己的新密码。服务端优先读取环境变量；未设置时才使用初始密码 `wobudubo`。不要把真实密码提交到公开仓库。

## 邀请链接

部署到 Render 后，管理员创建房间，在牌桌顶部点「邀请链接」即可复制当前站点域名加房间号的完整链接。由于最终域名由 Render 部署时分配，本代码不会预先写死一个未经确认的公网 URL。

## 部署

```bash
npm install
npm test
npm start
```

将项目文件上传至 GitHub 仓库根目录并部署到 Render。Render 会执行 `npm install` 和 `npm start`。

## 测试

- `npm test`：8 项测试通过（包括管理员账号密码验证、原有德州规则和稳定玩家 ID）。
- `node --check server.js`、`node --check game.js`、`node --check auth.js`：通过。
- 前端内嵌 JavaScript：通过语法检查。
- WebSocket 双设备联机需在 Render 部署后使用真实公网环境验收。

## V3.5.0 修复记录

- WebSocket 广播按玩家 PID 生成私有状态；客户端优先按 PID 定位本人，旧状态兼容时回退到本地昵称。
- 每位玩家只收到自己的两张底牌，其他未摊牌玩家的底牌继续脱敏。
- 四个主操作按钮统一为固定文案和固定顺序；非行动玩家看到相同按钮但不可操作。加注输入区保留固定位置并在不可操作时禁用。
- 桌面/横屏布局为左侧动作记录、中间牌桌、右侧个人手牌；HTML 使用 no-store 响应头，避免旧页面缓存造成版本混用。
- 页面显示 BUILD 3.5.0，便于核对客户端版本。


## V3.8.0

- Player chat is displayed as a moderate-speed, three-lane top-screen barrage; the static chat transcript is hidden while chat input and quick replies remain available.
- Each browser device receives a persistent per-room identity token. Rejoining with the same token and player ID restores the existing seat; a device cannot switch IDs within the same room, and a player ID cannot be claimed by another device.
- Player IDs accept only Chinese characters, Latin letters and digits (1–8 characters). Invalid names are assigned the next available `玩家1`, `玩家2`, etc.
- Increased the wooden table-knock Check sound level.

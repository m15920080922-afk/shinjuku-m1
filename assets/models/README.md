# GLB 资产接入

把 `gojo.glb`、`sukuna.glb`、`mahoraga_wheel.glb` 或 `shrine.glb` 放到当前目录。使用自包含 GLB，将贴图和动画一并嵌入。开发环境刷新页面即可加载。正式交付时重新运行 `npm run build`，Vite 会将模型打包为本地资源。

- 人物采用 Y 轴向上，正面朝 `+Z`，脚底位于原点。五条悟站立高度 1.82m，宿傩为 1.80m。手部节点可用 `Hand.L` / `Hand.R` 或 `LeftHand` / `RightHand`，供咒力焰跟随。
- 法阵采用居中原点，源资产在局部 XY 平面内竖立。游戏将其缩放至 0.88m、翻到水平面，再挂到宿傩头顶。
- 神龛采用 Y 轴向上，巨口朝 `+Z`，底座中心为原点，游戏将其归一至 14m 高。可使用 `ShrineMouthCore` 作为脉动自发光节点。
- 动作名为 `idle`、`run`、`attack_1`、`attack_2`、`attack_3`、`dash`、`cast_blue`、`cast_red`、`hit_react`、`domain_sign`。宿傩可额外提供 `dismantle_flick`。
- 默认跨动作融合时间 0.10s，苍位移使用 0.04s。省略或损坏的文件会回退到程序化资源。

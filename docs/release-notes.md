# SubBoost v2.13.1

## 中文

### 更新重点

- 新增 **Mihomo v1.19.36 Sudoku v2（Tsudoku）** 完整支持：
  - `SudokuNode` 类型与 YAML 字段排序补齐 `server-key`、`padding-rate`、`udp-mode`、`conns`、`httpmask` 等 v2 字段，同时向后兼容 v1。
  - 在协议字段规范化中校验 `padding-rate`（`0`–`1`）、`conns`（正整数）、`udp-mode`（`on` / `off` / `force`，仅 v2）及 v2 `table-type`（`prefer_ascii` / `prefer_entropy`）。
  - 表单节点源新增 **Sudoku / Tsudoku** 协议，支持可视化填写密钥、服务端公钥、编码表、填充率、UDP 模式与会话池大小，并保留 `httpmask` 等扩展字段透传。

## English

### Highlights

- Added full **Mihomo v1.19.36 Sudoku v2 (Tsudoku)** support:
  - Extended `SudokuNode` types and YAML field ordering with `server-key`, `padding-rate`, `udp-mode`, `conns`, and `httpmask` while keeping v1 backward compatibility.
  - Added protocol field normalization and validation for `padding-rate` (`0`–`1`), `conns` (positive integer), `udp-mode` (`on` / `off` / `force`, v2 only), and v2 `table-type` (`prefer_ascii` / `prefer_entropy`).
  - Added **Sudoku / Tsudoku** to form node sources for visual editing of credentials, `server-key`, `table-type`, `padding-rate`, `udp-mode`, and `conns` while preserving extra fields such as `httpmask`.

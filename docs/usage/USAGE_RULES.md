# 用量规则

当前实现入口为 `apps/video-tool/src/main/usage/`、`apps/video-tool/src/shared/usage/` 和 `packages/storage/src/usage*.ts`。具体模型规则及来源版本以源码冻结的证据为准；[来源清单](usage-sources-2026-10-10.json) 保留其原始核实日期和哈希。

## 统计原则

- API 回执优先，同一指标的实报取代估算；合法的 0、部分回执、total-only 和跨轮询回执分别保留。
- 同一请求的多输出不重复记整次用量；重试属于新的本机生成尝试，导入历史和结果恢复不计为本机新生成。
- Token、字符、图片张数及音视频秒数是不同计量单位，分别显示，不混入 Token 总数。
- 模型和服务名称使用任务接受时的可读快照；配置删除后不改成配置哈希，真正缺失的名称显示未知。
- 没有可核实计算依据时使用 `unavailable`，不能用字符、图片或秒数冒充 Token。

## 已实现估算与限制

Ark 图片的面积估算仅用于源码明确列出的精确 Seedream 型号、已完成且输出数完整的任务，依赖实际解码尺寸和经过验证的连接/响应合同；不使用请求分辨率冒充输出尺寸。当前只接受无需猜测取整方向的整数结果，未核实型号或不完整事实显示不可用。

Seedance 的 reviewed 视频规则位于 `packages/storage/src/reviewedVideoUsage.ts`。涉及参考视频的最低用量表、未核实取整规则或缺少可信 Draft 两阶段关系时不估算。当前普通视频引用不能证明官方 Draft finalize 关联，不套用通用折扣，也不把 Draft 视频时长当成原始输入时长。

相关回归位于 `CanonicalUsageRepair.test.ts`、`ArkImageUsageEstimate.test.ts`、`CanonicalUsageService.test.ts`、`packages/storage/src/usageRepair.test.ts`、`packages/provider-adapters/src/image2/usageReceipt.test.ts` 及 Renderer 的 usage 交互测试。新增规则先核实来源，再增加对应事实和行为测试。

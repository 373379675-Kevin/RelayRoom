# 接入模型和已有 Agent

先新建真实成员，为每位成员选择协议、基础地址、模型或应用、职责和密钥。可以直接与成员私聊，也可以把多名成员加入同一项目，选一位能按[规定格式](engine.md)输出 JSON 的项目经理。一次完整的项目任务至少包含计划、执行和验收三次调用，每次都可能消耗服务商额度。建议先用演示成员熟悉交接步骤。

## 基础地址怎么填

基础地址保留服务商要求的版本路径，例如 `/v1`。最后一列由程序自动追加，不要重复填写。模型名称使用你在服务商处有权调用的模型 ID。网页会员账号、浏览器 Cookie 和登录令牌不能代替模型接口密钥。

| 服务与文档 | 成员协议 | 基础地址示例 | 自动追加 |
| --- | --- | --- | --- |
| [OpenAI Chat Completions](https://developers.openai.com/api/reference/resources/chat/subresources/completions/methods/create) | OpenAI 兼容 | `https://api.openai.com/v1` | `/chat/completions` |
| [DeepSeek](https://api-docs.deepseek.com/) | OpenAI 兼容 | `https://api.deepseek.com` | `/chat/completions` |
| [本机 Ollama](https://docs.ollama.com/api/openai-compatibility) | OpenAI 兼容 | `http://localhost:11434/v1` | `/chat/completions` |
| [OpenAI Responses](https://developers.openai.com/api/docs/guides/streaming-responses) | OpenAI Responses | `https://api.openai.com/v1` | `/responses` |
| [Claude Messages](https://platform.claude.com/docs/en/build-with-claude/streaming) | Anthropic | `https://api.anthropic.com/v1` | `/messages` |
| [Dify 对话应用](https://docs.dify.ai/en/api-reference/chat-messages/send-chat-message) | Dify | `https://api.dify.ai/v1` | `/chat-messages` |

- **本地模型**需先启动服务，模型名称应与本地已安装的名称一致。只允许 `localhost`、`127.0.0.1` 和 `[::1]` 使用 HTTP，本机免鉴权服务的密钥可以留空。
- **其他兼容服务**可填写自己的 HTTPS 基础地址。不要在地址中放用户名、密码或查询参数。程序拒绝跟随重定向，修改服务地址或协议后需要重新填写密钥。远端会接收对应请求中的项目资料和密钥，请确认服务的归属。
- **Dify**使用已发布应用的 App API Key。[Agent](https://docs.dify.ai/en/api-reference/guides/agent)、[Chatbot 和旧版 Agent](https://docs.dify.ai/en/api-reference/guides/chat)、[Chatflow](https://docs.dify.ai/en/api-reference/guides/chatflow) 都通过对话接口接入。每次请求传入空的 `inputs`，以成员 ID 作为 `user`，将当前指令与上下文拼成 `query`，不复用旧会话 ID。应用需要处理这段输入并返回文字。仅支持能自动完成的流程，暂不适用于要求填写自定义变量、需要人工输入节点或使用独立 Workflow 运行接口的应用。
- **本地演示**使用固定规则和模拟回复。演示成员与真实成员分属不同项目。

## 私聊交接时发送了什么

每次私聊调用都会重建这段会话的可见记录，包括置顶要求、最早的请求、各位成员的历史回答、修改意见、未完成的草稿和交接标记。适配器把整段原文作为最后一条用户消息发送，保留空格、换行和发言顺序。接手者使用自己的角色指令。其他会话、上一位成员的私有指令、接口密钥和原始报错不会自动拼入交接内容。用户粘贴进对话的文字仍会随历史发送。

| 接口 | 发送方式 |
| --- | --- |
| OpenAI 兼容 | `messages` 中的最后一条用户消息包含完整记录 |
| OpenAI Responses | `input` 包含完整记录，显式设置 [`truncation: "disabled"`](https://platform.openai.com/docs/api-reference/responses/create)，不复用之前的响应 ID |
| Claude Messages | 系统指令在 `system` 中，私聊原文在 `messages` 中 |
| Dify | 每次用新会话，`query` 包含当前成员的角色指令和完整记录 |

长对话反复发送会增加输入费用。实际能容纳多少内容受模型、网关和远端应用的配置影响。若服务明确拒绝超长输入，例如返回 HTTP 413、`context_length_exceeded` 或 [`prompt is too long`](https://platform.claude.com/docs/en/build-with-claude/context-windows)，本轮会暂停并保留原文，可转给上下文容量更大的成员。若回答是在**生成过程中**达到长度限制，已收到的部分会作为中断草稿保存。两种情况都不会把成员标为额度耗尽。外部应用自行删减或改写输入且未报告时，本地无法检测这种变化。

演示私聊可用「岛屿来信」样例查看接力效果。第一轮确定品牌和语气，下一轮改为无糖柚子冷萃、26 元、不打折。交接后，接手者将沿用中断前的开头，补齐价格和行动引导。演示使用本地模板，回复中的引用可能节选，发送给真实接口的私聊记录保持完整。

## 断流和额度

适配器优先接收 SSE 流式文本，也可处理完整 JSON 答案。对话接口明确拒绝流式选项且尚未开始生成时，适配器会尝试一次非流式请求，Dify 始终使用流式请求。思考事件、工具调用参数和原始错误正文不转发给团队。

收到 [HTTP 402](https://api-docs.deepseek.com/quick_start/error_codes)、明确的余额不足、项目消费上限或[额度耗尽错误](https://developers.openai.com/api/docs/guides/error-codes)时，成员会停止接单。普通的 HTTP 429 表示限流，优先按服务商给出的 `Retry-After` 进入冷却。配置两个成员使用同一计费账户时，两者可能一起耗尽额度。应用不主动查询账户余额。

单次调用默认最多 120 秒。断流、超时或服务报错后，系统在[接力记录](engine.md)保留已经收到的可见文字。没有返回任何内容时，下一位从任务说明和已完成成果出发。暂停本地请求不保证远端已经停止执行或停止计费。自动对外写入、发送消息或支付的工作流需要在服务端自行检查重复执行，并保留人工确认。

## 本机验证

```sh
node --test tests/providers.test.mjs
```

测试只在回环地址启动临时 HTTP 服务，不需要真实密钥。跨协议测试让模拟项目经理分工，第一项任务正常完成，第二项由 Dify 收到半段文字后报额度不足，下一位通过 Claude Messages 接收目标、前一项成果、当前要求和中断草稿，最后由项目经理验收。

私聊测试通过四组跨协议交接，逐字符比对接收方实际收到的记录与交接快照，覆盖超长历史、多种发言角色、中文、表情、制表符、不同换行符以及中断草稿。测试检验本地组装和传输，不验证任何具体服务商的在线容量或计费策略。

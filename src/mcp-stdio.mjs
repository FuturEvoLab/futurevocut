// `futurevocut mcp`: for agents that start MCP servers as a command. It forwards
// stdio to the /mcp endpoint of the editor that is already running, so the agent
// edits the project the person has open.

import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";

export async function runStdioBridge({ port }) {
  const url = new URL(`http://127.0.0.1:${port}/mcp`);
  const stdio = new StdioServerTransport();
  let http = null;

  const notRunning = (id) =>
    stdio.send({
      jsonrpc: "2.0",
      id,
      error: {
        code: -32000,
        message: `FuturEvoCut 编辑器没有在运行（端口 ${port}）。请先在终端运行 futurevocut 打开工程，再重试。FuturEvoCut is not running on port ${port}: start it with \`futurevocut <project>\` first.`,
      },
    });

  function connect() {
    const t = new StreamableHTTPClientTransport(url);
    t.onmessage = (m) => stdio.send(m);
    t.onerror = () => {};
    t.onclose = () => {
      if (http === t) http = null;
    };
    return t.start().then(() => t);
  }

  stdio.onmessage = async (message) => {
    try {
      if (!http || message.method === "initialize") http = await connect();
      await http.send(message);
    } catch (err) {
      http = null;
      if (message.id !== undefined) await notRunning(message.id);
      else process.stderr.write(`[futurevocut mcp] ${err?.message ?? err}\n`);
    }
  };
  stdio.onclose = () => process.exit(0);
  await stdio.start();
}

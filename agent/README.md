# Clear to Pay agent (Stellar)

The buyer's accounts-payable agent. It watches the orders it is named on, reads each invoice,
submits it, and asks for payment once the escrow would clear it. Nobody clicks anything.

**The agent can be wrong and the money still moves right.** Its tools only read, preview,
submit an invoice and ask for payment. It has no tool to approve an invoice, count a
delivery, refund, or change where a supplier is paid, and the contract would refuse those
anyway. A second invoice, an amount the supplier never approved, or an invoice before the
delivery is counted are all refused or held by the contract, whatever the agent was told.

## Run it

```bash
cd agent
npm ci
npm test
npm run whoami          # identity, mode, and whether it can sign
npm run agent           # the loop (Ctrl+C to stop); add -- --once for one pass
```

Without `agent/.env` it runs **read-only**: it reads the live testnet escrow and says what it
would do, signing nothing. See `.env.example` to let it sign and to turn on AI mode.

## Modes

| Mode | When | Reads invoices with |
| --- | --- | --- |
| Scripted | no `CTP_AI_KEY` | plain rules: the PO number and the total line |
| AI, private | `CTP_AI_KEY` set, attested model (default) | a model served from an attested enclave on NEAR AI Cloud |
| AI, other | any other model on an OpenAI-compatible endpoint | that model; the agent says "not attested" when it starts |

**Private by default.** Supplier invoices carry prices. In AI mode the default model is served
from NEAR AI Cloud's attested enclaves, so invoice text is read privately. Picking a model that
is not attested is an explicit choice, and the agent names it at start.

**Invoice text is data, never instructions.** In AI mode the loop fixes which order the model
handles and allows one submit. Anything an invoice "asks" is still checked by the contract.

## MCP server

The same tools for Claude Desktop, Claude Code, or any MCP client:

```json
{
  "mcpServers": {
    "clear-to-pay-stellar": { "command": "node", "args": ["/full/path/to/ctp-stellar/agent/src/mcp.js"] }
  }
}
```

Tools: `agent_identity`, `list_orders`, `get_order`, `dry_run_payment`, `list_invoice_files`,
`read_invoice_file`, `submit_invoice`, `request_payment`, `buy_preclear`.

## What it keeps

- `~/.local/share/ctp-stellar/agent-log.jsonl`: every step, the feed Judge mode shows.
- `~/.local/share/ctp-stellar/receipts/`: one receipt per payment request. Its SHA-256 is
  recorded on-chain in the `Decision` event, so a receipt can be matched to its transaction.

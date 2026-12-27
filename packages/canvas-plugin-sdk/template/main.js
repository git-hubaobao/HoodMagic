export default {
  "tools": [
    {
      "id": "read",
      "node": "note",
      "mode": "read",
      "permission": "agent.read",
      "approval": {
        "zh": "读取选中便签",
        "en": "Read selected note"
      },
      "target": "selected-node",
      "inputSchema": {
        "type": "object",
        "properties": {},
        "required": [],
        "additionalProperties": false
      }
    }
  ],
  "generation": []
}

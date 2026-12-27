export default {
  "nodes": [
    {
      "id": "note",
      "title": {
        "zh": "便签",
        "en": "Note"
      },
      "ports": [
        {
          "id": "text",
          "direction": "out",
          "kind": "text"
        }
      ],
      "size": {
        "width": 340,
        "height": 230
      },
      "renderer": {
        "kind": "text",
        "port": "text"
      },
      "inspector": "body",
      "serializer": "json",
      "schemaVersion": 2,
      "schema": {
        "type": "object",
        "properties": {
          "text": {
            "type": "string",
            "maxLength": 20000
          }
        },
        "required": [
          "text"
        ],
        "additionalProperties": false
      },
      "migrations": [
        {
          "from": 1,
          "rename": {
            "from": "body",
            "to": "text"
          }
        }
      ]
    }
  ],
  "panels": [
    {
      "id": "body",
      "title": {
        "zh": "便签正文",
        "en": "Note text"
      },
      "location": "inspector",
      "field": "text"
    }
  ],
  "toolbar": [
    {
      "id": "save",
      "node": "note",
      "label": {
        "zh": "存入素材库",
        "en": "Save to library"
      },
      "icon": "library",
      "permission": "asset.text.create",
      "command": "publish",
      "undo": "node"
    },
    {
      "id": "reset",
      "node": "note",
      "label": {
        "zh": "清空",
        "en": "Clear"
      },
      "icon": "rotate-ccw",
      "permission": "node.edit",
      "command": "reset",
      "undo": "node"
    }
  ],
  "adapters": [
    {
      "id": "plain",
      "node": "note",
      "kind": "text",
      "port": "text",
      "preview": "plain",
      "import": "managed",
      "export": "managed",
      "original": "sha256"
    }
  ]
}

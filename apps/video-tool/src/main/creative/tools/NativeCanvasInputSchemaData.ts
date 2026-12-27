// Generated from NativeCanvasInputTypes.ts. Run node scripts/generate-native-output-schemas.mjs.
export const nativeCanvasInputSchemaData = {
  "schemas": {
    "canvas_operations": {
      "$ref": "#/$defs/c0_ReadonlyArray"
    }
  },
  "definitions": {
    "c2_Readonly": {
      "type": "object",
      "properties": {
        "type": {
          "const": "edit_text_document"
        },
        "nodeId": {
          "type": "string"
        },
        "documentText": {
          "type": "string"
        },
        "selection": {
          "$ref": "#/$defs/c3_Readonly"
        },
        "importedSelection": {
          "$ref": "#/$defs/c4_object"
        }
      },
      "required": [
        "type",
        "nodeId",
        "documentText"
      ],
      "additionalProperties": false
    },
    "c3_Readonly": {
      "type": "object",
      "properties": {
        "revision": {
          "type": "number"
        },
        "runId": {
          "type": "string"
        },
        "artifactId": {
          "type": "string"
        }
      },
      "required": [
        "revision"
      ],
      "additionalProperties": false
    },
    "c5_WorkflowImportedSelection": {
      "type": "object",
      "properties": {
        "snapshotId": {
          "type": "string"
        },
        "outputId": {
          "type": "string"
        },
        "mode": {
          "$ref": "#/$defs/c6_object"
        }
      },
      "required": [
        "snapshotId",
        "outputId",
        "mode"
      ],
      "additionalProperties": false
    },
    "c6_object": {
      "anyOf": [
        {
          "const": "fallback"
        },
        {
          "const": "pinned"
        }
      ]
    },
    "c4_object": {
      "anyOf": [
        {
          "type": "null"
        },
        {
          "$ref": "#/$defs/c5_WorkflowImportedSelection"
        }
      ]
    },
    "c7_Readonly": {
      "type": "object",
      "properties": {
        "type": {
          "const": "remove_nodes"
        },
        "nodeIds": {
          "$ref": "#/$defs/c8_ReadonlyArray"
        }
      },
      "required": [
        "type",
        "nodeIds"
      ],
      "additionalProperties": false
    },
    "c8_ReadonlyArray": {
      "type": "array",
      "items": {
        "type": "string"
      }
    },
    "c9_Readonly": {
      "type": "object",
      "properties": {
        "type": {
          "const": "move_nodes"
        },
        "positions": {
          "$ref": "#/$defs/c10_Readonly"
        }
      },
      "required": [
        "type",
        "positions"
      ],
      "additionalProperties": false
    },
    "c10_Readonly": {
      "type": "object",
      "properties": {},
      "required": [],
      "additionalProperties": {
        "$ref": "#/$defs/c11_WorkflowPosition"
      }
    },
    "c11_WorkflowPosition": {
      "type": "object",
      "properties": {
        "x": {
          "type": "number"
        },
        "y": {
          "type": "number"
        }
      },
      "required": [
        "x",
        "y"
      ],
      "additionalProperties": false
    },
    "c12_Readonly": {
      "type": "object",
      "properties": {
        "type": {
          "const": "disconnect_edges"
        },
        "edgeIds": {
          "$ref": "#/$defs/c8_ReadonlyArray"
        }
      },
      "required": [
        "type",
        "edgeIds"
      ],
      "additionalProperties": false
    },
    "c13_Readonly": {
      "type": "object",
      "properties": {
        "type": {
          "const": "replace_groups"
        },
        "groups": {
          "$ref": "#/$defs/c14_ReadonlyArray"
        }
      },
      "required": [
        "type",
        "groups"
      ],
      "additionalProperties": false
    },
    "c15_Readonly": {
      "type": "object",
      "properties": {
        "id": {
          "type": "string"
        },
        "name": {
          "type": "string"
        },
        "color": {
          "$ref": "#/$defs/c16_WorkflowGroupColor"
        }
      },
      "required": [
        "id",
        "name"
      ],
      "additionalProperties": false
    },
    "c16_WorkflowGroupColor": {
      "anyOf": [
        {
          "const": "neutral"
        },
        {
          "const": "green"
        },
        {
          "const": "blue"
        },
        {
          "const": "purple"
        },
        {
          "const": "amber"
        },
        {
          "const": "rose"
        }
      ]
    },
    "c14_ReadonlyArray": {
      "type": "array",
      "items": {
        "$ref": "#/$defs/c15_Readonly"
      }
    },
    "c17_object": {
      "type": "object",
      "properties": {
        "type": {
          "const": "replace_archived_edges"
        },
        "edges": {
          "$ref": "#/$defs/c18_ReadonlyArray"
        }
      },
      "required": [
        "type",
        "edges"
      ],
      "additionalProperties": false
    },
    "c20_object": {
      "type": "object",
      "properties": {
        "id": {
          "type": "string"
        },
        "sourceNodeId": {
          "type": "string"
        },
        "targetNodeId": {
          "type": "string"
        },
        "order": {
          "const": 0
        },
        "sourceHandle": {
          "const": "silentVideo"
        },
        "targetHandle": {
          "const": "sequencePicture"
        }
      },
      "required": [
        "id",
        "sourceNodeId",
        "targetNodeId",
        "order",
        "sourceHandle",
        "targetHandle"
      ],
      "additionalProperties": false
    },
    "c21_object": {
      "type": "object",
      "properties": {
        "id": {
          "type": "string"
        },
        "sourceNodeId": {
          "type": "string"
        },
        "targetNodeId": {
          "type": "string"
        },
        "order": {
          "const": 0
        },
        "sourceHandle": {
          "const": "separatedAudio"
        },
        "targetHandle": {
          "const": "sequenceAudio"
        }
      },
      "required": [
        "id",
        "sourceNodeId",
        "targetNodeId",
        "order",
        "sourceHandle",
        "targetHandle"
      ],
      "additionalProperties": false
    },
    "c22_object": {
      "type": "object",
      "properties": {
        "id": {
          "type": "string"
        },
        "order": {
          "type": "number"
        },
        "sourceNodeId": {
          "type": "string"
        },
        "targetNodeId": {
          "type": "string"
        },
        "inputRole": {
          "$ref": "#/$defs/c23_object"
        },
        "binding": {
          "$ref": "#/$defs/c24_object"
        },
        "sourceHandle": {
          "$ref": "#/$defs/c30_object"
        },
        "targetHandle": {
          "$ref": "#/$defs/c31_object"
        }
      },
      "required": [
        "id",
        "order",
        "sourceNodeId",
        "targetNodeId",
        "sourceHandle",
        "targetHandle"
      ],
      "additionalProperties": false
    },
    "c23_object": {
      "anyOf": [
        {
          "const": "first_frame"
        },
        {
          "const": "last_frame"
        }
      ]
    },
    "c25___type": {
      "type": "object",
      "properties": {
        "mode": {
          "const": "storyboard_row"
        },
        "sourceNodeId": {
          "type": "string"
        },
        "bookId": {
          "type": "string"
        },
        "rowId": {
          "type": "string"
        },
        "policy": {
          "const": "follow_latest"
        }
      },
      "required": [
        "mode",
        "sourceNodeId",
        "bookId",
        "rowId",
        "policy"
      ],
      "additionalProperties": false
    },
    "c26___type": {
      "type": "object",
      "properties": {
        "mode": {
          "const": "asset"
        },
        "sourceNodeId": {
          "type": "string"
        },
        "assetId": {
          "type": "string"
        },
        "outputRole": {
          "type": "string"
        }
      },
      "required": [
        "mode",
        "sourceNodeId",
        "assetId"
      ],
      "additionalProperties": false
    },
    "c27___type": {
      "type": "object",
      "properties": {
        "mode": {
          "const": "imported"
        },
        "sourceNodeId": {
          "type": "string"
        },
        "snapshotId": {
          "type": "string"
        },
        "outputId": {
          "type": "string"
        },
        "outputRole": {
          "type": "string"
        }
      },
      "required": [
        "mode",
        "sourceNodeId",
        "snapshotId",
        "outputId"
      ],
      "additionalProperties": false
    },
    "c28___type": {
      "type": "object",
      "properties": {
        "mode": {
          "const": "follow_active"
        },
        "sourceNodeId": {
          "type": "string"
        },
        "outputRole": {
          "type": "string"
        }
      },
      "required": [
        "mode",
        "sourceNodeId"
      ],
      "additionalProperties": false
    },
    "c29___type": {
      "type": "object",
      "properties": {
        "mode": {
          "const": "pinned"
        },
        "sourceNodeId": {
          "type": "string"
        },
        "runId": {
          "type": "string"
        },
        "artifactId": {
          "type": "string"
        },
        "contentIdentity": {
          "type": "string"
        },
        "outputRole": {
          "type": "string"
        }
      },
      "required": [
        "mode",
        "sourceNodeId",
        "runId",
        "artifactId"
      ],
      "additionalProperties": false
    },
    "c24_object": {
      "anyOf": [
        {
          "$ref": "#/$defs/c25___type"
        },
        {
          "$ref": "#/$defs/c26___type"
        },
        {
          "$ref": "#/$defs/c27___type"
        },
        {
          "$ref": "#/$defs/c28___type"
        },
        {
          "$ref": "#/$defs/c29___type"
        }
      ]
    },
    "c30_object": {
      "anyOf": [
        {
          "const": "video"
        },
        {
          "const": "audio"
        },
        {
          "const": "text"
        },
        {
          "const": "image"
        },
        {
          "const": "sequence"
        },
        {
          "type": "string"
        }
      ]
    },
    "c31_object": {
      "anyOf": [
        {
          "const": "prompt"
        },
        {
          "const": "referenceImages"
        },
        {
          "const": "referenceVideos"
        },
        {
          "const": "referenceAudios"
        },
        {
          "const": "shotInput"
        },
        {
          "const": "sequenceMedia"
        },
        {
          "const": "localMedia"
        }
      ]
    },
    "c19_NativeCanvasEdge": {
      "anyOf": [
        {
          "$ref": "#/$defs/c20_object"
        },
        {
          "$ref": "#/$defs/c21_object"
        },
        {
          "$ref": "#/$defs/c22_object"
        }
      ]
    },
    "c18_ReadonlyArray": {
      "type": "array",
      "items": {
        "$ref": "#/$defs/c19_NativeCanvasEdge"
      }
    },
    "c32_object": {
      "type": "object",
      "properties": {
        "type": {
          "const": "add_nodes"
        },
        "insertAt": {
          "type": "number"
        },
        "nodes": {
          "$ref": "#/$defs/c33_ReadonlyArray"
        }
      },
      "required": [
        "type",
        "nodes"
      ],
      "additionalProperties": false
    },
    "c35_WorkflowLocalMediaRecipeNode": {
      "type": "object",
      "properties": {
        "id": {
          "type": "string"
        },
        "position": {
          "$ref": "#/$defs/c11_WorkflowPosition"
        },
        "groupId": {
          "type": "string"
        },
        "importedSelection": {
          "$ref": "#/$defs/c5_WorkflowImportedSelection"
        },
        "type": {
          "const": "local_media_recipe"
        },
        "data": {
          "$ref": "#/$defs/c36___type"
        }
      },
      "required": [
        "id",
        "position",
        "type",
        "data"
      ],
      "additionalProperties": false
    },
    "c36___type": {
      "type": "object",
      "properties": {
        "name": {
          "type": "string"
        },
        "recipe": {
          "$ref": "#/$defs/c37_LocalMediaRecipe"
        }
      },
      "required": [
        "name",
        "recipe"
      ],
      "additionalProperties": false
    },
    "c38_object": {
      "type": "object",
      "properties": {
        "kind": {
          "const": "render_sequence"
        },
        "frameRate": {
          "$ref": "#/$defs/c39___type"
        },
        "width": {
          "type": "number"
        },
        "height": {
          "type": "number"
        }
      },
      "required": [
        "kind",
        "frameRate",
        "width",
        "height"
      ],
      "additionalProperties": false
    },
    "c39___type": {
      "type": "object",
      "properties": {
        "numerator": {
          "type": "number"
        },
        "denominator": {
          "type": "number"
        }
      },
      "required": [
        "numerator",
        "denominator"
      ],
      "additionalProperties": false
    },
    "c40___type": {
      "type": "object",
      "properties": {
        "kind": {
          "const": "extract_frame"
        },
        "frame": {
          "$ref": "#/$defs/c41_object"
        }
      },
      "required": [
        "kind",
        "frame"
      ],
      "additionalProperties": false
    },
    "c42___type": {
      "type": "object",
      "properties": {
        "mode": {
          "$ref": "#/$defs/c43_object"
        }
      },
      "required": [
        "mode"
      ],
      "additionalProperties": false
    },
    "c43_object": {
      "anyOf": [
        {
          "const": "first"
        },
        {
          "const": "last"
        }
      ]
    },
    "c44___type": {
      "type": "object",
      "properties": {
        "mode": {
          "const": "at"
        },
        "atMs": {
          "type": "number"
        }
      },
      "required": [
        "mode",
        "atMs"
      ],
      "additionalProperties": false
    },
    "c41_object": {
      "anyOf": [
        {
          "$ref": "#/$defs/c42___type"
        },
        {
          "$ref": "#/$defs/c44___type"
        }
      ]
    },
    "c45___type": {
      "type": "object",
      "properties": {
        "kind": {
          "const": "separate_av"
        },
        "audioStreamIndex": {
          "type": "number"
        }
      },
      "required": [
        "kind"
      ],
      "additionalProperties": false
    },
    "c46_object": {
      "type": "object",
      "properties": {
        "kind": {
          "const": "crop_resize"
        },
        "crop": {
          "$ref": "#/$defs/c47_object"
        },
        "width": {
          "type": "number"
        },
        "height": {
          "type": "number"
        }
      },
      "required": [
        "kind",
        "width",
        "height"
      ],
      "additionalProperties": false
    },
    "c47_object": {
      "type": "object",
      "properties": {
        "width": {
          "type": "number"
        },
        "height": {
          "type": "number"
        },
        "x": {
          "type": "number"
        },
        "y": {
          "type": "number"
        }
      },
      "required": [
        "width",
        "height",
        "x",
        "y"
      ],
      "additionalProperties": false
    },
    "c37_LocalMediaRecipe": {
      "anyOf": [
        {
          "$ref": "#/$defs/c38_object"
        },
        {
          "$ref": "#/$defs/c40___type"
        },
        {
          "$ref": "#/$defs/c45___type"
        },
        {
          "$ref": "#/$defs/c46_object"
        }
      ]
    },
    "c48_WorkflowStoryboardSourceNode": {
      "type": "object",
      "properties": {
        "id": {
          "type": "string"
        },
        "position": {
          "$ref": "#/$defs/c11_WorkflowPosition"
        },
        "groupId": {
          "type": "string"
        },
        "importedSelection": {
          "$ref": "#/$defs/c5_WorkflowImportedSelection"
        },
        "type": {
          "const": "storyboard_source"
        },
        "data": {
          "$ref": "#/$defs/c49___type"
        }
      },
      "required": [
        "id",
        "position",
        "type",
        "data"
      ],
      "additionalProperties": false
    },
    "c49___type": {
      "type": "object",
      "properties": {
        "bookId": {
          "type": "string"
        },
        "name": {
          "type": "string"
        },
        "rowScope": {
          "$ref": "#/$defs/c50_object"
        }
      },
      "required": [
        "bookId",
        "rowScope"
      ],
      "additionalProperties": false
    },
    "c51___type": {
      "type": "object",
      "properties": {
        "kind": {
          "const": "all"
        }
      },
      "required": [
        "kind"
      ],
      "additionalProperties": false
    },
    "c52___type": {
      "type": "object",
      "properties": {
        "kind": {
          "const": "selected"
        },
        "rowIds": {
          "$ref": "#/$defs/c8_ReadonlyArray"
        }
      },
      "required": [
        "kind",
        "rowIds"
      ],
      "additionalProperties": false
    },
    "c50_object": {
      "anyOf": [
        {
          "$ref": "#/$defs/c51___type"
        },
        {
          "$ref": "#/$defs/c52___type"
        }
      ]
    },
    "c53_WorkflowCompatibilityNode": {
      "type": "object",
      "properties": {
        "id": {
          "type": "string"
        },
        "position": {
          "$ref": "#/$defs/c11_WorkflowPosition"
        },
        "groupId": {
          "type": "string"
        },
        "importedSelection": {
          "$ref": "#/$defs/c5_WorkflowImportedSelection"
        },
        "type": {
          "const": "compatibility"
        },
        "data": {
          "$ref": "#/$defs/c54___type"
        }
      },
      "required": [
        "id",
        "position",
        "type",
        "data"
      ],
      "additionalProperties": false
    },
    "c54___type": {
      "type": "object",
      "properties": {
        "label": {
          "type": "string"
        },
        "archive": {
          "$ref": "#/$defs/c55___type"
        },
        "reason": {
          "$ref": "#/$defs/c68_object"
        }
      },
      "required": [
        "label",
        "archive",
        "reason"
      ],
      "additionalProperties": false
    },
    "c55___type": {
      "type": "object",
      "properties": {
        "schema": {
          "const": "hoodmagic-node-archive/1"
        },
        "originalType": {
          "type": "string"
        },
        "originalId": {
          "type": "string"
        },
        "nodeVersion": {
          "$ref": "#/$defs/c56_object"
        },
        "namespace": {
          "type": "string"
        },
        "payload": {
          "$ref": "#/$defs/c57___type"
        },
        "identityMap": {
          "$ref": "#/$defs/c61_Readonly"
        },
        "attachments": {
          "$ref": "#/$defs/c63_ReadonlyArray"
        },
        "files": {
          "$ref": "#/$defs/c66_ReadonlyArray"
        }
      },
      "required": [
        "schema",
        "originalType",
        "originalId",
        "nodeVersion",
        "namespace",
        "payload",
        "identityMap",
        "attachments"
      ],
      "additionalProperties": false
    },
    "c56_object": {
      "anyOf": [
        {
          "type": "string"
        },
        {
          "type": "number"
        }
      ]
    },
    "c57___type": {
      "type": "object",
      "properties": {},
      "required": [],
      "additionalProperties": {
        "$ref": "#/$defs/c58_WorkflowArchiveJson"
      }
    },
    "c59_Array": {
      "type": "array",
      "items": {
        "$ref": "#/$defs/c58_WorkflowArchiveJson"
      }
    },
    "c60___type": {
      "type": "object",
      "properties": {},
      "required": [],
      "additionalProperties": {
        "$ref": "#/$defs/c58_WorkflowArchiveJson"
      }
    },
    "c58_WorkflowArchiveJson": {
      "anyOf": [
        {
          "type": "null"
        },
        {
          "type": "string"
        },
        {
          "type": "number"
        },
        {
          "const": false
        },
        {
          "const": true
        },
        {
          "$ref": "#/$defs/c59_Array"
        },
        {
          "$ref": "#/$defs/c60___type"
        }
      ]
    },
    "c61_Readonly": {
      "type": "object",
      "properties": {},
      "required": [],
      "additionalProperties": {
        "$ref": "#/$defs/c62_Readonly"
      }
    },
    "c62_Readonly": {
      "type": "object",
      "properties": {},
      "required": [],
      "additionalProperties": {
        "type": "string"
      }
    },
    "c64___type": {
      "type": "object",
      "properties": {
        "kind": {
          "$ref": "#/$defs/c65_object"
        },
        "id": {
          "type": "string"
        }
      },
      "required": [
        "kind",
        "id"
      ],
      "additionalProperties": false
    },
    "c65_object": {
      "anyOf": [
        {
          "const": "material"
        },
        {
          "const": "input"
        },
        {
          "const": "snapshot"
        }
      ]
    },
    "c63_ReadonlyArray": {
      "type": "array",
      "items": {
        "$ref": "#/$defs/c64___type"
      }
    },
    "c67___type": {
      "type": "object",
      "properties": {
        "contentId": {
          "type": "string"
        },
        "sha256": {
          "type": "string"
        },
        "mimeType": {
          "type": "string"
        },
        "sizeBytes": {
          "type": "number"
        },
        "name": {
          "type": "string"
        },
        "missing": {
          "const": true
        }
      },
      "required": [
        "contentId",
        "sha256",
        "mimeType",
        "sizeBytes",
        "name"
      ],
      "additionalProperties": false
    },
    "c66_ReadonlyArray": {
      "type": "array",
      "items": {
        "$ref": "#/$defs/c67___type"
      }
    },
    "c68_object": {
      "anyOf": [
        {
          "const": "unsupported_node"
        },
        {
          "const": "invalid_parameters"
        }
      ]
    },
    "c69_WorkflowImportedResultNode": {
      "type": "object",
      "properties": {
        "id": {
          "type": "string"
        },
        "type": {
          "const": "imported_result"
        },
        "position": {
          "$ref": "#/$defs/c70___type"
        },
        "groupId": {
          "type": "string"
        },
        "data": {
          "$ref": "#/$defs/c71___type"
        }
      },
      "required": [
        "id",
        "type",
        "position",
        "data"
      ],
      "additionalProperties": false
    },
    "c70___type": {
      "type": "object",
      "properties": {
        "x": {
          "type": "number"
        },
        "y": {
          "type": "number"
        }
      },
      "required": [
        "x",
        "y"
      ],
      "additionalProperties": false
    },
    "c71___type": {
      "type": "object",
      "properties": {
        "name": {
          "type": "string"
        },
        "mediaKind": {
          "$ref": "#/$defs/c72_object"
        },
        "reference": {
          "$ref": "#/$defs/c73_Readonly"
        }
      },
      "required": [
        "name",
        "mediaKind",
        "reference"
      ],
      "additionalProperties": false
    },
    "c72_object": {
      "anyOf": [
        {
          "const": "video"
        },
        {
          "const": "audio"
        },
        {
          "const": "text"
        },
        {
          "const": "image"
        }
      ]
    },
    "c73_Readonly": {
      "type": "object",
      "properties": {
        "snapshotId": {
          "type": "string"
        },
        "outputId": {
          "type": "string"
        }
      },
      "required": [
        "snapshotId",
        "outputId"
      ],
      "additionalProperties": false
    },
    "c74_WorkflowImageAssetNode": {
      "type": "object",
      "properties": {
        "id": {
          "type": "string"
        },
        "position": {
          "$ref": "#/$defs/c11_WorkflowPosition"
        },
        "groupId": {
          "type": "string"
        },
        "importedSelection": {
          "$ref": "#/$defs/c5_WorkflowImportedSelection"
        },
        "type": {
          "const": "image_asset"
        },
        "data": {
          "$ref": "#/$defs/c75_WorkflowAssetNodeData"
        },
        "materialOrigin": {
          "$ref": "#/$defs/c78_Readonly"
        }
      },
      "required": [
        "id",
        "position",
        "type",
        "data"
      ],
      "additionalProperties": false
    },
    "c75_WorkflowAssetNodeData": {
      "type": "object",
      "properties": {
        "assetId": {
          "type": "string"
        },
        "assetUrl": {
          "type": "string"
        },
        "publicUrl": {
          "type": "string"
        },
        "previewUrl": {
          "type": "string"
        },
        "name": {
          "type": "string"
        },
        "status": {
          "$ref": "#/$defs/c76_AssetStatus"
        },
        "namespace": {
          "$ref": "#/$defs/c77_object"
        },
        "width": {
          "type": "number"
        },
        "height": {
          "type": "number"
        },
        "placeholder": {
          "const": true
        }
      },
      "required": [
        "assetId",
        "assetUrl",
        "name",
        "status",
        "namespace"
      ],
      "additionalProperties": false
    },
    "c76_AssetStatus": {
      "anyOf": [
        {
          "const": "Processing"
        },
        {
          "const": "Active"
        },
        {
          "const": "Failed"
        },
        {
          "const": "Unknown"
        }
      ]
    },
    "c77_object": {
      "anyOf": [
        {
          "const": "hoodmagic"
        },
        {
          "const": "public"
        }
      ]
    },
    "c78_Readonly": {
      "type": "object",
      "properties": {
        "node": {
          "$ref": "#/$defs/c79_object"
        },
        "incomingEdges": {
          "$ref": "#/$defs/c238_ReadonlyArray"
        }
      },
      "required": [
        "node",
        "incomingEdges"
      ],
      "additionalProperties": false
    },
    "c80_WorkflowAudioGenerationNode": {
      "type": "object",
      "properties": {
        "id": {
          "type": "string"
        },
        "position": {
          "$ref": "#/$defs/c11_WorkflowPosition"
        },
        "groupId": {
          "type": "string"
        },
        "importedSelection": {
          "$ref": "#/$defs/c5_WorkflowImportedSelection"
        },
        "type": {
          "const": "audio_generation"
        },
        "data": {
          "$ref": "#/$defs/c81_object"
        }
      },
      "required": [
        "id",
        "position",
        "type",
        "data"
      ],
      "additionalProperties": false
    },
    "c81_object": {
      "type": "object",
      "properties": {
        "label": {
          "type": "string"
        },
        "labelMode": {
          "$ref": "#/$defs/c82_WorkflowGenerationNodeLabelMode"
        },
        "transferRecipe": {
          "$ref": "#/$defs/c83_Readonly"
        },
        "prompt": {
          "type": "string"
        },
        "audioModeDrafts": {
          "$ref": "#/$defs/c88_Partial"
        },
        "audioIntent": {
          "$ref": "#/$defs/c98_object"
        },
        "audioContent": {
          "$ref": "#/$defs/c99___type"
        },
        "modelConfigId": {
          "type": "string"
        },
        "providerId": {
          "type": "string"
        },
        "model": {
          "type": "string"
        },
        "parameterState": {
          "$ref": "#/$defs/c90_Readonly"
        },
        "voice": {
          "type": "string"
        },
        "responseFormat": {
          "$ref": "#/$defs/c93_object"
        },
        "speed": {
          "type": "number"
        },
        "audioReferenceAssets": {
          "$ref": "#/$defs/c94_ReadonlyArray"
        },
        "sourceAsset": {
          "$ref": "#/$defs/c102_WorkflowEmbeddedAsset"
        },
        "outputAssetId": {
          "type": "string"
        },
        "outputUrl": {
          "type": "string"
        }
      },
      "required": [
        "label",
        "prompt",
        "providerId",
        "model"
      ],
      "additionalProperties": false
    },
    "c82_WorkflowGenerationNodeLabelMode": {
      "anyOf": [
        {
          "const": "default"
        },
        {
          "const": "custom"
        }
      ]
    },
    "c83_Readonly": {
      "type": "object",
      "properties": {
        "version": {
          "const": 1
        },
        "source": {
          "const": "chat_result"
        },
        "missingFields": {
          "$ref": "#/$defs/c8_ReadonlyArray"
        },
        "inputs": {
          "$ref": "#/$defs/c84_ReadonlyArray"
        }
      },
      "required": [
        "version",
        "source",
        "missingFields",
        "inputs"
      ],
      "additionalProperties": false
    },
    "c85_Readonly": {
      "type": "object",
      "properties": {
        "key": {
          "type": "string"
        },
        "mediaKind": {
          "$ref": "#/$defs/c86_object"
        },
        "role": {
          "type": "string"
        },
        "order": {
          "type": "number"
        },
        "state": {
          "$ref": "#/$defs/c87_object"
        },
        "contentId": {
          "type": "string"
        },
        "contentIdentity": {
          "type": "string"
        },
        "assetId": {
          "type": "string"
        }
      },
      "required": [
        "key",
        "mediaKind",
        "role",
        "order",
        "state"
      ],
      "additionalProperties": false
    },
    "c86_object": {
      "anyOf": [
        {
          "const": "video"
        },
        {
          "const": "audio"
        },
        {
          "const": "image"
        },
        {
          "const": "document"
        }
      ]
    },
    "c87_object": {
      "anyOf": [
        {
          "const": "unretained"
        },
        {
          "const": "retained"
        },
        {
          "const": "missing"
        }
      ]
    },
    "c84_ReadonlyArray": {
      "type": "array",
      "items": {
        "$ref": "#/$defs/c85_Readonly"
      }
    },
    "c88_Partial": {
      "type": "object",
      "properties": {
        "speech": {
          "$ref": "#/$defs/c89_Readonly"
        },
        "music": {
          "$ref": "#/$defs/c89_Readonly"
        },
        "video_to_sound": {
          "$ref": "#/$defs/c89_Readonly"
        },
        "text_to_sound": {
          "$ref": "#/$defs/c89_Readonly"
        }
      },
      "required": [],
      "additionalProperties": false
    },
    "c89_Readonly": {
      "type": "object",
      "properties": {
        "prompt": {
          "type": "string"
        },
        "providerId": {
          "type": "string"
        },
        "model": {
          "type": "string"
        },
        "modelConfigId": {
          "type": "string"
        },
        "parameterState": {
          "$ref": "#/$defs/c90_Readonly"
        },
        "voice": {
          "type": "string"
        },
        "responseFormat": {
          "$ref": "#/$defs/c93_object"
        },
        "speed": {
          "type": "number"
        },
        "audioReferenceAssets": {
          "$ref": "#/$defs/c94_ReadonlyArray"
        }
      },
      "required": [
        "prompt",
        "providerId",
        "model"
      ],
      "additionalProperties": false
    },
    "c90_Readonly": {
      "type": "object",
      "properties": {
        "schemaId": {
          "type": "string"
        },
        "values": {
          "$ref": "#/$defs/c91_Readonly"
        }
      },
      "required": [
        "schemaId",
        "values"
      ],
      "additionalProperties": false
    },
    "c91_Readonly": {
      "type": "object",
      "properties": {},
      "required": [],
      "additionalProperties": {
        "$ref": "#/$defs/c92_WorkflowAudioParameterPrimitive"
      }
    },
    "c92_WorkflowAudioParameterPrimitive": {
      "anyOf": [
        {
          "type": "string"
        },
        {
          "type": "number"
        },
        {
          "const": false
        },
        {
          "const": true
        }
      ]
    },
    "c93_object": {
      "anyOf": [
        {
          "const": "mp3"
        },
        {
          "const": "wav"
        },
        {
          "const": "aac"
        },
        {
          "const": "flac"
        },
        {
          "const": "opus"
        },
        {
          "const": "pcm"
        }
      ]
    },
    "c95_WorkflowRecipeReferenceAsset": {
      "type": "object",
      "properties": {
        "name": {
          "type": "string"
        },
        "width": {
          "type": "number"
        },
        "height": {
          "type": "number"
        },
        "assetId": {
          "type": "string"
        },
        "assetUrl": {
          "type": "string"
        },
        "publicUrl": {
          "type": "string"
        },
        "previewUrl": {
          "type": "string"
        },
        "status": {
          "$ref": "#/$defs/c76_AssetStatus"
        },
        "namespace": {
          "$ref": "#/$defs/c77_object"
        },
        "mediaType": {
          "$ref": "#/$defs/c96_object"
        },
        "role": {
          "$ref": "#/$defs/c97_VideoContentRole"
        },
        "order": {
          "type": "number"
        }
      },
      "required": [
        "name",
        "assetId",
        "assetUrl",
        "status",
        "namespace",
        "mediaType"
      ],
      "additionalProperties": false
    },
    "c96_object": {
      "anyOf": [
        {
          "const": "Image"
        },
        {
          "const": "Video"
        },
        {
          "const": "Audio"
        }
      ]
    },
    "c97_VideoContentRole": {
      "anyOf": [
        {
          "const": "first_frame"
        },
        {
          "const": "last_frame"
        },
        {
          "const": "reference_image"
        },
        {
          "const": "reference_video"
        },
        {
          "const": "reference_audio"
        }
      ]
    },
    "c94_ReadonlyArray": {
      "type": "array",
      "items": {
        "$ref": "#/$defs/c95_WorkflowRecipeReferenceAsset"
      }
    },
    "c98_object": {
      "anyOf": [
        {
          "const": "speech"
        },
        {
          "const": "music"
        },
        {
          "const": "video_to_sound"
        },
        {
          "const": "text_to_sound"
        },
        {
          "const": "sound"
        }
      ]
    },
    "c99___type": {
      "type": "object",
      "properties": {
        "lyrics": {
          "type": "string"
        },
        "instrumental": {
          "type": "boolean"
        },
        "musicInputMode": {
          "$ref": "#/$defs/c100_object"
        },
        "modePrompts": {
          "$ref": "#/$defs/c101_Partial"
        },
        "speechInstruction": {
          "type": "string"
        }
      },
      "required": [
        "lyrics",
        "instrumental",
        "musicInputMode"
      ],
      "additionalProperties": false
    },
    "c100_object": {
      "anyOf": [
        {
          "const": "description"
        },
        {
          "const": "lyrics"
        },
        {
          "const": "auto_lyrics"
        }
      ]
    },
    "c101_Partial": {
      "type": "object",
      "properties": {
        "speech": {
          "type": "string"
        },
        "music": {
          "type": "string"
        },
        "video_to_sound": {
          "type": "string"
        },
        "text_to_sound": {
          "type": "string"
        },
        "sound": {
          "type": "string"
        },
        "legacySpeech": {
          "type": "string"
        }
      },
      "required": [],
      "additionalProperties": false
    },
    "c102_WorkflowEmbeddedAsset": {
      "type": "object",
      "properties": {
        "name": {
          "type": "string"
        },
        "width": {
          "type": "number"
        },
        "height": {
          "type": "number"
        },
        "assetId": {
          "type": "string"
        },
        "assetUrl": {
          "type": "string"
        },
        "publicUrl": {
          "type": "string"
        },
        "previewUrl": {
          "type": "string"
        },
        "status": {
          "$ref": "#/$defs/c76_AssetStatus"
        },
        "namespace": {
          "$ref": "#/$defs/c77_object"
        }
      },
      "required": [
        "name",
        "assetId",
        "assetUrl",
        "status",
        "namespace"
      ],
      "additionalProperties": false
    },
    "c103_WorkflowVideoGenerationNode": {
      "type": "object",
      "properties": {
        "id": {
          "type": "string"
        },
        "position": {
          "$ref": "#/$defs/c11_WorkflowPosition"
        },
        "groupId": {
          "type": "string"
        },
        "importedSelection": {
          "$ref": "#/$defs/c5_WorkflowImportedSelection"
        },
        "type": {
          "const": "video_generation"
        },
        "data": {
          "$ref": "#/$defs/c104_object"
        }
      },
      "required": [
        "id",
        "position",
        "type",
        "data"
      ],
      "additionalProperties": false
    },
    "c104_object": {
      "type": "object",
      "properties": {
        "label": {
          "type": "string"
        },
        "labelMode": {
          "$ref": "#/$defs/c82_WorkflowGenerationNodeLabelMode"
        },
        "transferRecipe": {
          "$ref": "#/$defs/c83_Readonly"
        },
        "officialRegistrations": {
          "$ref": "#/$defs/c105_ReadonlyArray"
        },
        "minimax": {
          "$ref": "#/$defs/c109_Readonly"
        },
        "kling": {
          "$ref": "#/$defs/c112_Readonly"
        },
        "providerResources": {
          "$ref": "#/$defs/c119_ReadonlyArray"
        },
        "bailian": {
          "$ref": "#/$defs/c121_Readonly"
        },
        "draft": {
          "type": "boolean"
        },
        "avatar": {
          "$ref": "#/$defs/c149_Readonly"
        },
        "lipSync": {
          "$ref": "#/$defs/c150_Readonly"
        },
        "motionControl": {
          "$ref": "#/$defs/c151_Readonly"
        },
        "annotationPrompt": {
          "$ref": "#/$defs/c152_Readonly"
        },
        "annotationDocument": {
          "$ref": "#/$defs/c155_Readonly"
        },
        "attachments": {
          "$ref": "#/$defs/c156_ReadonlyArray"
        },
        "outputFormat": {
          "$ref": "#/$defs/c160_object"
        },
        "primarySource": {
          "$ref": "#/$defs/c161_VideoPrimarySourceIdentity"
        },
        "extendDirection": {
          "$ref": "#/$defs/c165_object"
        },
        "editRange": {
          "$ref": "#/$defs/c166_Readonly"
        },
        "storyboardInput": {
          "$ref": "#/$defs/c167_Readonly"
        },
        "prompt": {
          "type": "string"
        },
        "requiredCapability": {
          "const": "text-to-video"
        },
        "provider": {
          "$ref": "#/$defs/c180_VideoProviderType"
        },
        "model": {
          "type": "string"
        },
        "modelConfigId": {
          "type": "string"
        },
        "resolution": {
          "$ref": "#/$defs/c178_VideoResolution"
        },
        "ratio": {
          "$ref": "#/$defs/c181_VideoRatio"
        },
        "duration": {
          "type": "number"
        },
        "generateAudio": {
          "type": "boolean"
        },
        "enableWebSearch": {
          "type": "boolean"
        },
        "watermark": {
          "type": "boolean"
        },
        "returnLastFrame": {
          "type": "boolean"
        },
        "seed": {
          "$ref": "#/$defs/c179_object"
        },
        "generationMode": {
          "$ref": "#/$defs/c182_VideoGenerationMode"
        },
        "frameInputs": {
          "$ref": "#/$defs/c183_Readonly"
        },
        "primarySourceNodeId": {
          "type": "string"
        },
        "operationReferenceAssets": {
          "$ref": "#/$defs/c94_ReadonlyArray"
        },
        "videoOperationDrafts": {
          "$ref": "#/$defs/c191_Partial"
        },
        "videoOperationSourceDrafts": {
          "$ref": "#/$defs/c193_Record"
        },
        "functionMode": {
          "$ref": "#/$defs/c196_object"
        },
        "sourceAsset": {
          "$ref": "#/$defs/c102_WorkflowEmbeddedAsset"
        },
        "selectedRunId": {
          "type": "string"
        },
        "selection": {
          "$ref": "#/$defs/c197_Readonly"
        },
        "stale": {
          "type": "boolean"
        }
      },
      "required": [
        "label",
        "resolution",
        "ratio",
        "duration",
        "generateAudio",
        "enableWebSearch",
        "watermark",
        "returnLastFrame"
      ],
      "additionalProperties": false
    },
    "c106_Readonly": {
      "type": "object",
      "properties": {
        "kind": {
          "const": "official_registration"
        },
        "registrationId": {
          "type": "string"
        },
        "mediaKind": {
          "$ref": "#/$defs/c107_object"
        },
        "role": {
          "$ref": "#/$defs/c108_object"
        }
      },
      "required": [
        "kind",
        "registrationId",
        "mediaKind",
        "role"
      ],
      "additionalProperties": false
    },
    "c107_object": {
      "anyOf": [
        {
          "const": "video"
        },
        {
          "const": "audio"
        },
        {
          "const": "image"
        }
      ]
    },
    "c108_object": {
      "anyOf": [
        {
          "const": "reference_image"
        },
        {
          "const": "reference_video"
        },
        {
          "const": "reference_audio"
        }
      ]
    },
    "c105_ReadonlyArray": {
      "type": "array",
      "items": {
        "$ref": "#/$defs/c106_Readonly"
      }
    },
    "c109_Readonly": {
      "type": "object",
      "properties": {
        "promptExpansionMode": {
          "$ref": "#/$defs/c110_object"
        },
        "videoAgent": {
          "$ref": "#/$defs/c111_Readonly"
        }
      },
      "required": [],
      "additionalProperties": false
    },
    "c110_object": {
      "anyOf": [
        {
          "const": "disabled"
        },
        {
          "const": "balanced"
        },
        {
          "const": "quality"
        }
      ]
    },
    "c111_Readonly": {
      "type": "object",
      "properties": {
        "templateId": {
          "type": "string"
        }
      },
      "required": [
        "templateId"
      ],
      "additionalProperties": false
    },
    "c112_Readonly": {
      "type": "object",
      "properties": {
        "editSession": {
          "$ref": "#/$defs/c113_Readonly"
        },
        "multiShot": {
          "type": "boolean"
        },
        "audio": {
          "$ref": "#/$defs/c116_object"
        },
        "elements": {
          "$ref": "#/$defs/c117_ReadonlyArray"
        }
      },
      "required": [],
      "additionalProperties": false
    },
    "c113_Readonly": {
      "type": "object",
      "properties": {
        "receiptId": {
          "type": "string"
        },
        "selectionRevision": {
          "type": "number"
        },
        "editMode": {
          "$ref": "#/$defs/c114_object"
        },
        "quality": {
          "$ref": "#/$defs/c115_object"
        },
        "negativePrompt": {
          "type": "string"
        }
      },
      "required": [
        "receiptId",
        "selectionRevision",
        "editMode",
        "quality"
      ],
      "additionalProperties": false
    },
    "c114_object": {
      "anyOf": [
        {
          "const": "addition"
        },
        {
          "const": "swap"
        },
        {
          "const": "removal"
        }
      ]
    },
    "c115_object": {
      "anyOf": [
        {
          "const": "std"
        },
        {
          "const": "pro"
        }
      ]
    },
    "c116_object": {
      "anyOf": [
        {
          "const": "native"
        },
        {
          "const": "original"
        },
        {
          "const": "off"
        }
      ]
    },
    "c118_Readonly": {
      "type": "object",
      "properties": {
        "receiptId": {
          "type": "string"
        },
        "alias": {
          "type": "string"
        }
      },
      "required": [
        "receiptId",
        "alias"
      ],
      "additionalProperties": false
    },
    "c117_ReadonlyArray": {
      "type": "array",
      "items": {
        "$ref": "#/$defs/c118_Readonly"
      }
    },
    "c120_Readonly": {
      "type": "object",
      "properties": {
        "kind": {
          "const": "provider_resource"
        },
        "receiptId": {
          "type": "string"
        },
        "scope": {
          "type": "string"
        },
        "version": {
          "type": "string"
        },
        "mediaKind": {
          "$ref": "#/$defs/c107_object"
        }
      },
      "required": [
        "kind",
        "receiptId",
        "scope",
        "version",
        "mediaKind"
      ],
      "additionalProperties": false
    },
    "c119_ReadonlyArray": {
      "type": "array",
      "items": {
        "$ref": "#/$defs/c120_Readonly"
      }
    },
    "c121_Readonly": {
      "type": "object",
      "properties": {
        "animateAnyone": {
          "$ref": "#/$defs/c122_Readonly"
        },
        "emojiPreset": {
          "type": "string"
        },
        "emo": {
          "$ref": "#/$defs/c124_Readonly"
        },
        "livePortrait": {
          "$ref": "#/$defs/c126_Readonly"
        },
        "promptExtend": {
          "type": "boolean"
        },
        "negativePrompt": {
          "type": "string"
        },
        "shotType": {
          "$ref": "#/$defs/c127_object"
        },
        "audioSetting": {
          "$ref": "#/$defs/c128_object"
        },
        "style": {
          "$ref": "#/$defs/c129_Readonly"
        },
        "reference": {
          "$ref": "#/$defs/c130_Readonly"
        },
        "vace": {
          "$ref": "#/$defs/c134_Readonly"
        },
        "retalk": {
          "$ref": "#/$defs/c148_Readonly"
        }
      },
      "required": [],
      "additionalProperties": false
    },
    "c122_Readonly": {
      "type": "object",
      "properties": {
        "templateReceiptId": {
          "type": "string"
        },
        "useReferenceImageBackground": {
          "type": "boolean"
        },
        "videoRatio": {
          "$ref": "#/$defs/c123_object"
        }
      },
      "required": [
        "templateReceiptId"
      ],
      "additionalProperties": false
    },
    "c123_object": {
      "anyOf": [
        {
          "const": "9:16"
        },
        {
          "const": "3:4"
        }
      ]
    },
    "c124_Readonly": {
      "type": "object",
      "properties": {
        "styleLevel": {
          "$ref": "#/$defs/c125_object"
        }
      },
      "required": [],
      "additionalProperties": false
    },
    "c125_object": {
      "anyOf": [
        {
          "const": "normal"
        },
        {
          "const": "calm"
        },
        {
          "const": "active"
        }
      ]
    },
    "c126_Readonly": {
      "type": "object",
      "properties": {
        "template": {
          "$ref": "#/$defs/c125_object"
        },
        "eyeMoveFrequency": {
          "type": "number"
        },
        "framesPerSecond": {
          "type": "number"
        },
        "mouthMoveStrength": {
          "type": "number"
        },
        "pasteBack": {
          "type": "boolean"
        },
        "headMoveStrength": {
          "type": "number"
        }
      },
      "required": [],
      "additionalProperties": false
    },
    "c127_object": {
      "anyOf": [
        {
          "const": "single"
        },
        {
          "const": "multi"
        }
      ]
    },
    "c128_object": {
      "anyOf": [
        {
          "const": "auto"
        },
        {
          "const": "origin"
        }
      ]
    },
    "c129_Readonly": {
      "type": "object",
      "properties": {
        "id": {
          "type": "number"
        },
        "framesPerSecond": {
          "type": "number"
        },
        "animateEmotion": {
          "type": "boolean"
        },
        "superResolution": {
          "type": "boolean"
        }
      },
      "required": [
        "id"
      ],
      "additionalProperties": false
    },
    "c130_Readonly": {
      "type": "object",
      "properties": {
        "firstFrameImageIndex": {
          "type": "number"
        },
        "voices": {
          "$ref": "#/$defs/c131_ReadonlyArray"
        }
      },
      "required": [],
      "additionalProperties": false
    },
    "c132_Readonly": {
      "type": "object",
      "properties": {
        "mediaKind": {
          "$ref": "#/$defs/c133_object"
        },
        "referenceIndex": {
          "type": "number"
        },
        "audioIndex": {
          "type": "number"
        }
      },
      "required": [
        "mediaKind",
        "referenceIndex",
        "audioIndex"
      ],
      "additionalProperties": false
    },
    "c133_object": {
      "anyOf": [
        {
          "const": "video"
        },
        {
          "const": "image"
        }
      ]
    },
    "c131_ReadonlyArray": {
      "type": "array",
      "items": {
        "$ref": "#/$defs/c132_Readonly"
      }
    },
    "c134_Readonly": {
      "type": "object",
      "properties": {
        "function": {
          "$ref": "#/$defs/c135_object"
        },
        "imageRoles": {
          "$ref": "#/$defs/c136_ReadonlyArray"
        },
        "controlCondition": {
          "$ref": "#/$defs/c138_object"
        },
        "strength": {
          "type": "number"
        },
        "mask": {
          "$ref": "#/$defs/c139_Readonly"
        },
        "maskType": {
          "$ref": "#/$defs/c140_object"
        },
        "expandRatio": {
          "type": "number"
        },
        "expandMode": {
          "$ref": "#/$defs/c141_object"
        },
        "outpaint": {
          "$ref": "#/$defs/c142_Readonly"
        },
        "extensionFrames": {
          "$ref": "#/$defs/c143_ReadonlyArray"
        },
        "extensionMedia": {
          "$ref": "#/$defs/c145_ReadonlyArray"
        }
      },
      "required": [
        "function"
      ],
      "additionalProperties": false
    },
    "c135_object": {
      "anyOf": [
        {
          "const": "image_reference"
        },
        {
          "const": "video_repainting"
        },
        {
          "const": "video_edit"
        },
        {
          "const": "video_extension"
        },
        {
          "const": "video_outpainting"
        }
      ]
    },
    "c137_object": {
      "anyOf": [
        {
          "const": "obj"
        },
        {
          "const": "bg"
        }
      ]
    },
    "c136_ReadonlyArray": {
      "type": "array",
      "items": {
        "$ref": "#/$defs/c137_object"
      }
    },
    "c138_object": {
      "anyOf": [
        {
          "const": "posebodyface"
        },
        {
          "const": "posebody"
        },
        {
          "const": "depth"
        },
        {
          "const": "scribble"
        }
      ]
    },
    "c139_Readonly": {
      "type": "object",
      "properties": {
        "kind": {
          "$ref": "#/$defs/c133_object"
        },
        "referenceIndex": {
          "type": "number"
        },
        "frameId": {
          "type": "number"
        }
      },
      "required": [
        "kind",
        "referenceIndex"
      ],
      "additionalProperties": false
    },
    "c140_object": {
      "anyOf": [
        {
          "const": "tracking"
        },
        {
          "const": "fixed"
        }
      ]
    },
    "c141_object": {
      "anyOf": [
        {
          "const": "original"
        },
        {
          "const": "hull"
        },
        {
          "const": "bbox"
        }
      ]
    },
    "c142_Readonly": {
      "type": "object",
      "properties": {
        "top": {
          "type": "number"
        },
        "bottom": {
          "type": "number"
        },
        "left": {
          "type": "number"
        },
        "right": {
          "type": "number"
        }
      },
      "required": [],
      "additionalProperties": false
    },
    "c144_Readonly": {
      "type": "object",
      "properties": {
        "kind": {
          "$ref": "#/$defs/c23_object"
        },
        "referenceIndex": {
          "type": "number"
        }
      },
      "required": [
        "kind",
        "referenceIndex"
      ],
      "additionalProperties": false
    },
    "c143_ReadonlyArray": {
      "type": "array",
      "items": {
        "$ref": "#/$defs/c144_Readonly"
      }
    },
    "c146_Readonly": {
      "type": "object",
      "properties": {
        "kind": {
          "$ref": "#/$defs/c147_object"
        },
        "referenceIndex": {
          "type": "number"
        }
      },
      "required": [
        "kind",
        "referenceIndex"
      ],
      "additionalProperties": false
    },
    "c147_object": {
      "anyOf": [
        {
          "const": "first_clip"
        },
        {
          "const": "last_clip"
        },
        {
          "const": "control_video"
        }
      ]
    },
    "c145_ReadonlyArray": {
      "type": "array",
      "items": {
        "$ref": "#/$defs/c146_Readonly"
      }
    },
    "c148_Readonly": {
      "type": "object",
      "properties": {
        "extendVideo": {
          "type": "boolean"
        },
        "faceMatchThreshold": {
          "type": "number"
        }
      },
      "required": [],
      "additionalProperties": false
    },
    "c149_Readonly": {
      "type": "object",
      "properties": {
        "quality": {
          "$ref": "#/$defs/c115_object"
        }
      },
      "required": [],
      "additionalProperties": false
    },
    "c150_Readonly": {
      "type": "object",
      "properties": {
        "detectionId": {
          "type": "string"
        },
        "faceId": {
          "type": "string"
        },
        "audioStartMs": {
          "type": "number"
        },
        "audioEndMs": {
          "type": "number"
        },
        "insertAtMs": {
          "type": "number"
        },
        "soundVolume": {
          "type": "number"
        },
        "originalAudioVolume": {
          "type": "number"
        }
      },
      "required": [],
      "additionalProperties": false
    },
    "c151_Readonly": {
      "type": "object",
      "properties": {
        "orientation": {
          "$ref": "#/$defs/c133_object"
        },
        "keepOriginalSound": {
          "type": "boolean"
        },
        "quality": {
          "$ref": "#/$defs/c115_object"
        }
      },
      "required": [],
      "additionalProperties": false
    },
    "c152_Readonly": {
      "type": "object",
      "properties": {
        "schemaVersion": {
          "const": 1
        },
        "bindings": {
          "$ref": "#/$defs/c153_ReadonlyArray"
        }
      },
      "required": [
        "schemaVersion",
        "bindings"
      ],
      "additionalProperties": false
    },
    "c154_Readonly": {
      "type": "object",
      "properties": {
        "bindingId": {
          "type": "string"
        },
        "entryId": {
          "type": "string"
        },
        "frameId": {
          "type": "string"
        },
        "sourceRevision": {
          "type": "string"
        },
        "timestamp": {
          "type": "number"
        }
      },
      "required": [
        "bindingId",
        "entryId",
        "frameId",
        "sourceRevision",
        "timestamp"
      ],
      "additionalProperties": false
    },
    "c153_ReadonlyArray": {
      "type": "array",
      "items": {
        "$ref": "#/$defs/c154_Readonly"
      }
    },
    "c155_Readonly": {
      "type": "object",
      "properties": {
        "id": {
          "type": "string"
        },
        "version": {
          "type": "number"
        },
        "sourceRevision": {
          "type": "string"
        }
      },
      "required": [
        "id",
        "version",
        "sourceRevision"
      ],
      "additionalProperties": false
    },
    "c158_Readonly": {
      "type": "object",
      "properties": {
        "kind": {
          "const": "web_link"
        },
        "url": {
          "type": "string"
        }
      },
      "required": [
        "kind",
        "url"
      ],
      "additionalProperties": false
    },
    "c159_Readonly": {
      "type": "object",
      "properties": {
        "kind": {
          "const": "document_asset"
        },
        "assetId": {
          "type": "string"
        }
      },
      "required": [
        "kind",
        "assetId"
      ],
      "additionalProperties": false
    },
    "c157_VideoOperationAttachment": {
      "anyOf": [
        {
          "$ref": "#/$defs/c158_Readonly"
        },
        {
          "$ref": "#/$defs/c159_Readonly"
        }
      ]
    },
    "c156_ReadonlyArray": {
      "type": "array",
      "items": {
        "$ref": "#/$defs/c157_VideoOperationAttachment"
      }
    },
    "c160_object": {
      "anyOf": [
        {
          "const": "mp4"
        },
        {
          "const": "mov"
        }
      ]
    },
    "c162_Readonly": {
      "type": "object",
      "properties": {
        "kind": {
          "const": "asset"
        },
        "assetId": {
          "type": "string"
        }
      },
      "required": [
        "kind",
        "assetId"
      ],
      "additionalProperties": false
    },
    "c163_Readonly": {
      "type": "object",
      "properties": {
        "kind": {
          "const": "video_task"
        },
        "taskId": {
          "type": "string"
        }
      },
      "required": [
        "kind",
        "taskId"
      ],
      "additionalProperties": false
    },
    "c164_Readonly": {
      "type": "object",
      "properties": {
        "kind": {
          "const": "generation_artifact"
        },
        "artifactId": {
          "type": "string"
        },
        "runId": {
          "type": "string"
        }
      },
      "required": [
        "kind",
        "artifactId",
        "runId"
      ],
      "additionalProperties": false
    },
    "c161_VideoPrimarySourceIdentity": {
      "anyOf": [
        {
          "$ref": "#/$defs/c162_Readonly"
        },
        {
          "$ref": "#/$defs/c163_Readonly"
        },
        {
          "$ref": "#/$defs/c164_Readonly"
        }
      ]
    },
    "c165_object": {
      "anyOf": [
        {
          "const": "forward"
        },
        {
          "const": "backward"
        }
      ]
    },
    "c166_Readonly": {
      "type": "object",
      "properties": {
        "startSeconds": {
          "type": "number"
        },
        "endSeconds": {
          "type": "number"
        }
      },
      "required": [
        "startSeconds",
        "endSeconds"
      ],
      "additionalProperties": false
    },
    "c167_Readonly": {
      "type": "object",
      "properties": {
        "overrides": {
          "$ref": "#/$defs/c168_Readonly"
        },
        "bindingPolicyVersion": {
          "const": 1
        },
        "source": {
          "$ref": "#/$defs/c176_Readonly"
        },
        "localDraft": {
          "$ref": "#/$defs/c177_Omit"
        },
        "retainedSnapshotId": {
          "type": "string"
        }
      },
      "required": [
        "overrides"
      ],
      "additionalProperties": false
    },
    "c168_Readonly": {
      "type": "object",
      "properties": {
        "configuration": {
          "$ref": "#/$defs/c169_Readonly"
        },
        "disabledParameters": {
          "$ref": "#/$defs/c171_ReadonlyArray"
        },
        "prompt": {
          "$ref": "#/$defs/c173_Readonly"
        }
      },
      "required": [],
      "additionalProperties": false
    },
    "c169_Readonly": {
      "type": "object",
      "properties": {
        "mode": {
          "$ref": "#/$defs/c170_object"
        },
        "modelConfigId": {
          "$ref": "#/$defs/c170_object"
        },
        "aspectRatio": {
          "$ref": "#/$defs/c170_object"
        },
        "resolution": {
          "$ref": "#/$defs/c170_object"
        },
        "durationSeconds": {
          "$ref": "#/$defs/c170_object"
        },
        "generateAudio": {
          "$ref": "#/$defs/c170_object"
        },
        "seed": {
          "$ref": "#/$defs/c170_object"
        }
      },
      "required": [],
      "additionalProperties": false
    },
    "c170_object": {
      "anyOf": [
        {
          "type": "null"
        },
        {
          "type": "string"
        },
        {
          "type": "number"
        },
        {
          "const": false
        },
        {
          "const": true
        }
      ]
    },
    "c172_object": {
      "anyOf": [
        {
          "const": "mode"
        },
        {
          "const": "modelConfigId"
        },
        {
          "const": "aspectRatio"
        },
        {
          "const": "resolution"
        },
        {
          "const": "durationSeconds"
        },
        {
          "const": "generateAudio"
        },
        {
          "const": "seed"
        }
      ]
    },
    "c171_ReadonlyArray": {
      "type": "array",
      "items": {
        "$ref": "#/$defs/c172_object"
      }
    },
    "c173_Readonly": {
      "type": "object",
      "properties": {
        "mode": {
          "$ref": "#/$defs/c174_object"
        },
        "text": {
          "type": "string"
        },
        "contextEdit": {
          "$ref": "#/$defs/c175_Readonly"
        }
      },
      "required": [
        "mode",
        "text"
      ],
      "additionalProperties": false
    },
    "c174_object": {
      "anyOf": [
        {
          "const": "replace"
        },
        {
          "const": "append"
        }
      ]
    },
    "c175_Readonly": {
      "type": "object",
      "properties": {
        "sourceText": {
          "type": "string"
        },
        "text": {
          "type": "string"
        }
      },
      "required": [
        "sourceText",
        "text"
      ],
      "additionalProperties": false
    },
    "c176_Readonly": {
      "type": "object",
      "properties": {
        "bookId": {
          "type": "string"
        },
        "rowId": {
          "type": "string"
        }
      },
      "required": [
        "bookId",
        "rowId"
      ],
      "additionalProperties": false
    },
    "c177_Omit": {
      "type": "object",
      "properties": {
        "prompt": {
          "type": "string"
        },
        "model": {
          "type": "string"
        },
        "modelConfigId": {
          "type": "string"
        },
        "resolution": {
          "$ref": "#/$defs/c178_VideoResolution"
        },
        "generateAudio": {
          "type": "boolean"
        },
        "seed": {
          "$ref": "#/$defs/c179_object"
        },
        "label": {
          "type": "string"
        },
        "labelMode": {
          "$ref": "#/$defs/c82_WorkflowGenerationNodeLabelMode"
        },
        "transferRecipe": {
          "$ref": "#/$defs/c83_Readonly"
        },
        "officialRegistrations": {
          "$ref": "#/$defs/c105_ReadonlyArray"
        },
        "minimax": {
          "$ref": "#/$defs/c109_Readonly"
        },
        "kling": {
          "$ref": "#/$defs/c112_Readonly"
        },
        "providerResources": {
          "$ref": "#/$defs/c119_ReadonlyArray"
        },
        "bailian": {
          "$ref": "#/$defs/c121_Readonly"
        },
        "draft": {
          "type": "boolean"
        },
        "avatar": {
          "$ref": "#/$defs/c149_Readonly"
        },
        "lipSync": {
          "$ref": "#/$defs/c150_Readonly"
        },
        "motionControl": {
          "$ref": "#/$defs/c151_Readonly"
        },
        "annotationPrompt": {
          "$ref": "#/$defs/c152_Readonly"
        },
        "annotationDocument": {
          "$ref": "#/$defs/c155_Readonly"
        },
        "attachments": {
          "$ref": "#/$defs/c156_ReadonlyArray"
        },
        "outputFormat": {
          "$ref": "#/$defs/c160_object"
        },
        "primarySource": {
          "$ref": "#/$defs/c161_VideoPrimarySourceIdentity"
        },
        "extendDirection": {
          "$ref": "#/$defs/c165_object"
        },
        "editRange": {
          "$ref": "#/$defs/c166_Readonly"
        },
        "requiredCapability": {
          "const": "text-to-video"
        },
        "provider": {
          "$ref": "#/$defs/c180_VideoProviderType"
        },
        "ratio": {
          "$ref": "#/$defs/c181_VideoRatio"
        },
        "duration": {
          "type": "number"
        },
        "enableWebSearch": {
          "type": "boolean"
        },
        "watermark": {
          "type": "boolean"
        },
        "returnLastFrame": {
          "type": "boolean"
        },
        "generationMode": {
          "$ref": "#/$defs/c182_VideoGenerationMode"
        },
        "frameInputs": {
          "$ref": "#/$defs/c183_Readonly"
        },
        "primarySourceNodeId": {
          "type": "string"
        },
        "operationReferenceAssets": {
          "$ref": "#/$defs/c94_ReadonlyArray"
        },
        "videoOperationDrafts": {
          "$ref": "#/$defs/c191_Partial"
        },
        "videoOperationSourceDrafts": {
          "$ref": "#/$defs/c193_Record"
        },
        "functionMode": {
          "$ref": "#/$defs/c196_object"
        },
        "sourceAsset": {
          "$ref": "#/$defs/c102_WorkflowEmbeddedAsset"
        },
        "selectedRunId": {
          "type": "string"
        },
        "selection": {
          "$ref": "#/$defs/c197_Readonly"
        },
        "stale": {
          "type": "boolean"
        }
      },
      "required": [
        "resolution",
        "generateAudio",
        "label",
        "ratio",
        "duration",
        "enableWebSearch",
        "watermark",
        "returnLastFrame"
      ],
      "additionalProperties": false
    },
    "c178_VideoResolution": {
      "anyOf": [
        {
          "const": "360p"
        },
        {
          "const": "540p"
        },
        {
          "const": "480p"
        },
        {
          "const": "512p"
        },
        {
          "const": "720p"
        },
        {
          "const": "768p"
        },
        {
          "const": "1080p"
        },
        {
          "const": "2k"
        },
        {
          "const": "4k"
        }
      ]
    },
    "c179_object": {
      "type": "number"
    },
    "c180_VideoProviderType": {
      "anyOf": [
        {
          "const": "hoodmagic"
        },
        {
          "const": "minimax"
        },
        {
          "const": "kling"
        },
        {
          "const": "bailian"
        },
        {
          "const": "volcengine"
        },
        {
          "const": "google"
        },
        {
          "const": "moyu"
        }
      ]
    },
    "c181_VideoRatio": {
      "anyOf": [
        {
          "const": "9:16"
        },
        {
          "const": "3:4"
        },
        {
          "const": "adaptive"
        },
        {
          "const": "16:9"
        },
        {
          "const": "1:1"
        },
        {
          "const": "4:3"
        },
        {
          "const": "21:9"
        }
      ]
    },
    "c182_VideoGenerationMode": {
      "anyOf": [
        {
          "const": "first_frame"
        },
        {
          "const": "last_frame"
        },
        {
          "const": "reference"
        },
        {
          "const": "avatar"
        },
        {
          "const": "text_only"
        },
        {
          "const": "first_last_frame"
        },
        {
          "const": "edit"
        },
        {
          "const": "extend"
        },
        {
          "const": "lip_sync"
        },
        {
          "const": "motion_control"
        }
      ]
    },
    "c183_Readonly": {
      "type": "object",
      "properties": {
        "version": {
          "const": 1
        },
        "slots": {
          "$ref": "#/$defs/c184_ReadonlyArray"
        }
      },
      "required": [
        "version",
        "slots"
      ],
      "additionalProperties": false
    },
    "c185_Readonly": {
      "type": "object",
      "properties": {
        "role": {
          "$ref": "#/$defs/c186_WorkflowFrameRole"
        },
        "edgeId": {
          "type": "string"
        },
        "sourceNodeId": {
          "type": "string"
        },
        "source": {
          "$ref": "#/$defs/c187_WorkflowFrameSource"
        },
        "contentIdentity": {
          "type": "string"
        }
      },
      "required": [
        "role",
        "edgeId",
        "sourceNodeId",
        "source"
      ],
      "additionalProperties": false
    },
    "c186_WorkflowFrameRole": {
      "anyOf": [
        {
          "const": "first_frame"
        },
        {
          "const": "last_frame"
        }
      ]
    },
    "c188_Readonly": {
      "type": "object",
      "properties": {
        "kind": {
          "const": "asset"
        },
        "assetId": {
          "type": "string"
        }
      },
      "required": [
        "kind",
        "assetId"
      ],
      "additionalProperties": false
    },
    "c189_Readonly": {
      "type": "object",
      "properties": {
        "kind": {
          "const": "generation_artifact"
        },
        "runId": {
          "type": "string"
        },
        "artifactId": {
          "type": "string"
        }
      },
      "required": [
        "kind",
        "runId",
        "artifactId"
      ],
      "additionalProperties": false
    },
    "c190_Readonly": {
      "type": "object",
      "properties": {
        "kind": {
          "const": "imported"
        },
        "snapshotId": {
          "type": "string"
        },
        "outputId": {
          "type": "string"
        }
      },
      "required": [
        "kind",
        "snapshotId",
        "outputId"
      ],
      "additionalProperties": false
    },
    "c187_WorkflowFrameSource": {
      "anyOf": [
        {
          "$ref": "#/$defs/c188_Readonly"
        },
        {
          "$ref": "#/$defs/c189_Readonly"
        },
        {
          "$ref": "#/$defs/c190_Readonly"
        }
      ]
    },
    "c184_ReadonlyArray": {
      "type": "array",
      "items": {
        "$ref": "#/$defs/c185_Readonly"
      }
    },
    "c191_Partial": {
      "type": "object",
      "properties": {
        "normal": {
          "$ref": "#/$defs/c192_Omit"
        },
        "edit": {
          "$ref": "#/$defs/c192_Omit"
        },
        "extend": {
          "$ref": "#/$defs/c192_Omit"
        }
      },
      "required": [],
      "additionalProperties": false
    },
    "c192_Omit": {
      "type": "object",
      "properties": {
        "prompt": {
          "type": "string"
        },
        "model": {
          "type": "string"
        },
        "modelConfigId": {
          "type": "string"
        },
        "resolution": {
          "$ref": "#/$defs/c178_VideoResolution"
        },
        "generateAudio": {
          "type": "boolean"
        },
        "seed": {
          "$ref": "#/$defs/c179_object"
        },
        "storyboardInput": {
          "$ref": "#/$defs/c167_Readonly"
        },
        "label": {
          "type": "string"
        },
        "labelMode": {
          "$ref": "#/$defs/c82_WorkflowGenerationNodeLabelMode"
        },
        "transferRecipe": {
          "$ref": "#/$defs/c83_Readonly"
        },
        "officialRegistrations": {
          "$ref": "#/$defs/c105_ReadonlyArray"
        },
        "minimax": {
          "$ref": "#/$defs/c109_Readonly"
        },
        "kling": {
          "$ref": "#/$defs/c112_Readonly"
        },
        "providerResources": {
          "$ref": "#/$defs/c119_ReadonlyArray"
        },
        "bailian": {
          "$ref": "#/$defs/c121_Readonly"
        },
        "draft": {
          "type": "boolean"
        },
        "avatar": {
          "$ref": "#/$defs/c149_Readonly"
        },
        "lipSync": {
          "$ref": "#/$defs/c150_Readonly"
        },
        "motionControl": {
          "$ref": "#/$defs/c151_Readonly"
        },
        "annotationPrompt": {
          "$ref": "#/$defs/c152_Readonly"
        },
        "annotationDocument": {
          "$ref": "#/$defs/c155_Readonly"
        },
        "attachments": {
          "$ref": "#/$defs/c156_ReadonlyArray"
        },
        "outputFormat": {
          "$ref": "#/$defs/c160_object"
        },
        "primarySource": {
          "$ref": "#/$defs/c161_VideoPrimarySourceIdentity"
        },
        "extendDirection": {
          "$ref": "#/$defs/c165_object"
        },
        "editRange": {
          "$ref": "#/$defs/c166_Readonly"
        },
        "requiredCapability": {
          "const": "text-to-video"
        },
        "provider": {
          "$ref": "#/$defs/c180_VideoProviderType"
        },
        "ratio": {
          "$ref": "#/$defs/c181_VideoRatio"
        },
        "duration": {
          "type": "number"
        },
        "enableWebSearch": {
          "type": "boolean"
        },
        "watermark": {
          "type": "boolean"
        },
        "returnLastFrame": {
          "type": "boolean"
        },
        "generationMode": {
          "$ref": "#/$defs/c182_VideoGenerationMode"
        },
        "frameInputs": {
          "$ref": "#/$defs/c183_Readonly"
        },
        "primarySourceNodeId": {
          "type": "string"
        },
        "operationReferenceAssets": {
          "$ref": "#/$defs/c94_ReadonlyArray"
        },
        "videoOperationSourceDrafts": {
          "$ref": "#/$defs/c193_Record"
        },
        "functionMode": {
          "$ref": "#/$defs/c196_object"
        },
        "sourceAsset": {
          "$ref": "#/$defs/c102_WorkflowEmbeddedAsset"
        },
        "selectedRunId": {
          "type": "string"
        },
        "selection": {
          "$ref": "#/$defs/c197_Readonly"
        },
        "stale": {
          "type": "boolean"
        }
      },
      "required": [
        "resolution",
        "generateAudio",
        "label",
        "ratio",
        "duration",
        "enableWebSearch",
        "watermark",
        "returnLastFrame"
      ],
      "additionalProperties": false
    },
    "c193_Record": {
      "type": "object",
      "properties": {},
      "required": [],
      "additionalProperties": {
        "$ref": "#/$defs/c194_WorkflowVideoOperationSourcePromptDraft"
      }
    },
    "c194_WorkflowVideoOperationSourcePromptDraft": {
      "type": "object",
      "properties": {
        "annotationPrompt": {
          "$ref": "#/$defs/c152_Readonly"
        },
        "annotationDocument": {
          "$ref": "#/$defs/c155_Readonly"
        },
        "primarySource": {
          "$ref": "#/$defs/c161_VideoPrimarySourceIdentity"
        },
        "editRange": {
          "$ref": "#/$defs/c166_Readonly"
        },
        "generationMode": {
          "$ref": "#/$defs/c195_object"
        },
        "prompt": {
          "type": "string"
        }
      },
      "required": [
        "generationMode"
      ],
      "additionalProperties": false
    },
    "c195_object": {
      "anyOf": [
        {
          "const": "edit"
        },
        {
          "const": "extend"
        }
      ]
    },
    "c196_object": {
      "anyOf": [
        {
          "const": "generate"
        },
        {
          "const": "video_editor"
        },
        {
          "const": "video_extender"
        }
      ]
    },
    "c197_Readonly": {
      "type": "object",
      "properties": {
        "policy": {
          "$ref": "#/$defs/c198_object"
        },
        "runId": {
          "type": "string"
        },
        "artifactId": {
          "type": "string"
        },
        "acceptedAt": {
          "type": "string"
        },
        "submissionSequence": {
          "type": "number"
        },
        "availability": {
          "$ref": "#/$defs/c199_object"
        },
        "hasNewerVersion": {
          "type": "boolean"
        }
      },
      "required": [
        "policy",
        "availability",
        "hasNewerVersion"
      ],
      "additionalProperties": false
    },
    "c198_object": {
      "anyOf": [
        {
          "const": "pinned"
        },
        {
          "const": "auto_latest_success"
        }
      ]
    },
    "c199_object": {
      "anyOf": [
        {
          "const": "missing"
        },
        {
          "const": "none"
        },
        {
          "const": "available"
        }
      ]
    },
    "c200_WorkflowImageGenerationNode": {
      "type": "object",
      "properties": {
        "id": {
          "type": "string"
        },
        "position": {
          "$ref": "#/$defs/c11_WorkflowPosition"
        },
        "groupId": {
          "type": "string"
        },
        "importedSelection": {
          "$ref": "#/$defs/c5_WorkflowImportedSelection"
        },
        "type": {
          "const": "image_generation"
        },
        "data": {
          "$ref": "#/$defs/c201_object"
        }
      },
      "required": [
        "id",
        "position",
        "type",
        "data"
      ],
      "additionalProperties": false
    },
    "c202_object": {
      "type": "object",
      "properties": {
        "label": {
          "type": "string"
        },
        "labelMode": {
          "$ref": "#/$defs/c82_WorkflowGenerationNodeLabelMode"
        },
        "transferRecipe": {
          "$ref": "#/$defs/c83_Readonly"
        },
        "advancedOptions": {
          "$ref": "#/$defs/c203_Readonly"
        },
        "prompt": {
          "type": "string"
        },
        "providerProfileId": {
          "type": "string"
        },
        "modelConfigId": {
          "type": "string"
        },
        "aspectRatio": {
          "$ref": "#/$defs/c223_object"
        },
        "resolutionTier": {
          "$ref": "#/$defs/c224_object"
        },
        "size": {
          "type": "string"
        },
        "quality": {
          "$ref": "#/$defs/c225_object"
        },
        "outputFormat": {
          "$ref": "#/$defs/c226_object"
        },
        "count": {
          "type": "number"
        },
        "functionMode": {
          "$ref": "#/$defs/c227_object"
        },
        "invocationInputs": {
          "$ref": "#/$defs/c228_ReadonlyArray"
        },
        "imageReferenceAssets": {
          "$ref": "#/$defs/c94_ReadonlyArray"
        },
        "imageEditorSource": {
          "$ref": "#/$defs/c236_Readonly"
        },
        "editSizeOverride": {
          "type": "string"
        },
        "sourceAsset": {
          "$ref": "#/$defs/c102_WorkflowEmbeddedAsset"
        },
        "selection": {
          "$ref": "#/$defs/c197_Readonly"
        },
        "stale": {
          "type": "boolean"
        },
        "selectedRunId": false,
        "selectedOutputId": false
      },
      "required": [
        "label",
        "providerProfileId",
        "modelConfigId",
        "size",
        "quality",
        "outputFormat",
        "count"
      ],
      "additionalProperties": false
    },
    "c203_Readonly": {
      "type": "object",
      "properties": {
        "videoInputReceipt": {
          "type": "string"
        },
        "stream": {
          "type": "boolean"
        },
        "partialImages": {
          "type": "number"
        },
        "elements": {
          "$ref": "#/$defs/c204_ReadonlyArray"
        },
        "expansionUp": {
          "type": "number"
        },
        "expansionDown": {
          "type": "number"
        },
        "expansionLeft": {
          "type": "number"
        },
        "expansionRight": {
          "type": "number"
        },
        "layerDecomposition": {
          "type": "boolean"
        },
        "layerResolution": {
          "$ref": "#/$defs/c206_object"
        },
        "boundingBoxes": {
          "$ref": "#/$defs/c207_ReadonlyArray"
        },
        "colorPalette": {
          "$ref": "#/$defs/c210_ReadonlyArray"
        },
        "artStyle": {
          "$ref": "#/$defs/c212_object"
        },
        "sketchWeight": {
          "type": "number"
        },
        "sketchExtraction": {
          "type": "boolean"
        },
        "sketchColors": {
          "type": "string"
        },
        "background": {
          "$ref": "#/$defs/c213_object"
        },
        "inputFidelity": {
          "$ref": "#/$defs/c214_object"
        },
        "moderation": {
          "$ref": "#/$defs/c215_object"
        },
        "outputCompression": {
          "type": "number"
        },
        "seed": {
          "type": "number"
        },
        "watermark": {
          "type": "boolean"
        },
        "promptOptimizer": {
          "type": "boolean"
        },
        "styleType": {
          "$ref": "#/$defs/c216_object"
        },
        "styleWeight": {
          "type": "number"
        },
        "promptOptimizeMode": {
          "$ref": "#/$defs/c217_object"
        },
        "negativePrompt": {
          "type": "string"
        },
        "promptExtend": {
          "type": "boolean"
        },
        "promptExtendMode": {
          "$ref": "#/$defs/c218_object"
        },
        "thinking": {
          "type": "boolean"
        },
        "thinkingLevel": {
          "$ref": "#/$defs/c219_object"
        },
        "sequential": {
          "type": "boolean"
        },
        "imageOperation": {
          "$ref": "#/$defs/c220_object"
        },
        "sceneReferenceIndex": {
          "type": "number"
        },
        "styleReferenceIndex": {
          "type": "number"
        },
        "imageReference": {
          "$ref": "#/$defs/c221_object"
        },
        "imageFidelity": {
          "type": "number"
        },
        "humanFidelity": {
          "type": "number"
        },
        "resultType": {
          "$ref": "#/$defs/c222_object"
        }
      },
      "required": [],
      "additionalProperties": false
    },
    "c205_Readonly": {
      "type": "object",
      "properties": {
        "receiptId": {
          "type": "string"
        },
        "alias": {
          "type": "string"
        }
      },
      "required": [
        "receiptId",
        "alias"
      ],
      "additionalProperties": false
    },
    "c204_ReadonlyArray": {
      "type": "array",
      "items": {
        "$ref": "#/$defs/c205_Readonly"
      }
    },
    "c206_object": {
      "anyOf": [
        {
          "const": "auto"
        },
        {
          "const": "1K"
        },
        {
          "const": "1.5K"
        },
        {
          "const": "2K"
        }
      ]
    },
    "c209_object": {
      "type": "array",
      "items": {
        "type": "number"
      }
    },
    "c208_ReadonlyArray": {
      "type": "array",
      "items": {
        "$ref": "#/$defs/c209_object"
      }
    },
    "c207_ReadonlyArray": {
      "type": "array",
      "items": {
        "$ref": "#/$defs/c208_ReadonlyArray"
      }
    },
    "c211_Readonly": {
      "type": "object",
      "properties": {
        "hex": {
          "type": "string"
        },
        "ratio": {
          "type": "number"
        }
      },
      "required": [
        "hex",
        "ratio"
      ],
      "additionalProperties": false
    },
    "c210_ReadonlyArray": {
      "type": "array",
      "items": {
        "$ref": "#/$defs/c211_Readonly"
      }
    },
    "c212_object": {
      "anyOf": [
        {
          "const": "auto"
        },
        {
          "const": "3d cartoon"
        },
        {
          "const": "anime"
        },
        {
          "const": "oil painting"
        },
        {
          "const": "watercolor"
        },
        {
          "const": "sketch"
        },
        {
          "const": "chinese painting"
        },
        {
          "const": "flat illustration"
        }
      ]
    },
    "c213_object": {
      "anyOf": [
        {
          "const": "auto"
        },
        {
          "const": "opaque"
        },
        {
          "const": "transparent"
        }
      ]
    },
    "c214_object": {
      "anyOf": [
        {
          "const": "high"
        },
        {
          "const": "low"
        }
      ]
    },
    "c215_object": {
      "anyOf": [
        {
          "const": "auto"
        },
        {
          "const": "low"
        }
      ]
    },
    "c216_object": {
      "anyOf": [
        {
          "const": "漫画"
        },
        {
          "const": "元气"
        },
        {
          "const": "中世纪"
        },
        {
          "const": "水彩"
        }
      ]
    },
    "c217_object": {
      "anyOf": [
        {
          "const": "standard"
        },
        {
          "const": "fast"
        }
      ]
    },
    "c218_object": {
      "anyOf": [
        {
          "const": "direct"
        },
        {
          "const": "agent"
        }
      ]
    },
    "c219_object": {
      "anyOf": [
        {
          "const": "high"
        },
        {
          "const": "minimal"
        }
      ]
    },
    "c220_object": {
      "anyOf": [
        {
          "const": "standard"
        },
        {
          "const": "multi_reference"
        }
      ]
    },
    "c221_object": {
      "anyOf": [
        {
          "const": "subject"
        },
        {
          "const": "face"
        }
      ]
    },
    "c222_object": {
      "anyOf": [
        {
          "const": "single"
        },
        {
          "const": "series"
        }
      ]
    },
    "c223_object": {
      "anyOf": [
        {
          "const": "9:16"
        },
        {
          "const": "3:4"
        },
        {
          "const": "16:9"
        },
        {
          "const": "1:1"
        },
        {
          "const": "4:3"
        },
        {
          "const": "21:9"
        },
        {
          "const": "smart"
        },
        {
          "const": "3:2"
        },
        {
          "const": "2:3"
        },
        {
          "const": "1:4"
        },
        {
          "const": "1:8"
        },
        {
          "const": "4:1"
        },
        {
          "const": "4:5"
        },
        {
          "const": "5:4"
        },
        {
          "const": "8:1"
        }
      ]
    },
    "c224_object": {
      "anyOf": [
        {
          "const": "2k"
        },
        {
          "const": "4k"
        },
        {
          "const": "512px"
        },
        {
          "const": "1k"
        }
      ]
    },
    "c225_object": {
      "anyOf": [
        {
          "const": "auto"
        },
        {
          "const": "high"
        },
        {
          "const": "low"
        },
        {
          "const": "medium"
        },
        {
          "const": "xhigh"
        },
        {
          "const": "max"
        }
      ]
    },
    "c226_object": {
      "anyOf": [
        {
          "const": "png"
        },
        {
          "const": "jpeg"
        },
        {
          "const": "webp"
        }
      ]
    },
    "c227_object": {
      "anyOf": [
        {
          "const": "generate"
        },
        {
          "const": "image_editor"
        }
      ]
    },
    "c230_object": {
      "type": "object",
      "properties": {
        "role": {
          "$ref": "#/$defs/c231_object"
        },
        "order": {
          "type": "number"
        },
        "contentIdentity": {
          "type": "string"
        },
        "kind": {
          "const": "asset"
        },
        "assetId": {
          "type": "string"
        }
      },
      "required": [
        "role",
        "order",
        "contentIdentity",
        "kind",
        "assetId"
      ],
      "additionalProperties": false
    },
    "c231_object": {
      "anyOf": [
        {
          "const": "image"
        },
        {
          "const": "mask"
        }
      ]
    },
    "c232_object": {
      "type": "object",
      "properties": {
        "role": {
          "$ref": "#/$defs/c231_object"
        },
        "order": {
          "type": "number"
        },
        "contentIdentity": {
          "type": "string"
        },
        "kind": {
          "const": "generation_artifact"
        },
        "artifactId": {
          "type": "string"
        },
        "runId": {
          "type": "string"
        },
        "contentHash": {
          "type": "string"
        }
      },
      "required": [
        "role",
        "order",
        "contentIdentity",
        "kind",
        "artifactId",
        "runId",
        "contentHash"
      ],
      "additionalProperties": false
    },
    "c233_object": {
      "type": "object",
      "properties": {
        "role": {
          "$ref": "#/$defs/c231_object"
        },
        "order": {
          "type": "number"
        },
        "contentIdentity": {
          "type": "string"
        },
        "kind": {
          "const": "legacy_artifact"
        },
        "legacyArtifactId": {
          "type": "string"
        },
        "contentHash": {
          "type": "string"
        }
      },
      "required": [
        "role",
        "order",
        "contentIdentity",
        "kind",
        "legacyArtifactId",
        "contentHash"
      ],
      "additionalProperties": false
    },
    "c234_object": {
      "type": "object",
      "properties": {
        "role": {
          "$ref": "#/$defs/c231_object"
        },
        "order": {
          "type": "number"
        },
        "contentIdentity": {
          "type": "string"
        },
        "kind": {
          "const": "managed_input"
        },
        "inputId": {
          "type": "string"
        },
        "contentHash": {
          "type": "string"
        },
        "mimeType": {
          "$ref": "#/$defs/c235_object"
        },
        "width": {
          "type": "number"
        },
        "height": {
          "type": "number"
        },
        "sizeBytes": {
          "type": "number"
        }
      },
      "required": [
        "role",
        "order",
        "contentIdentity",
        "kind",
        "inputId",
        "contentHash",
        "mimeType",
        "width",
        "height",
        "sizeBytes"
      ],
      "additionalProperties": false
    },
    "c235_object": {
      "anyOf": [
        {
          "const": "image/png"
        },
        {
          "const": "image/jpeg"
        },
        {
          "const": "image/webp"
        }
      ]
    },
    "c229_WorkflowImageInvocationInput": {
      "anyOf": [
        {
          "$ref": "#/$defs/c230_object"
        },
        {
          "$ref": "#/$defs/c232_object"
        },
        {
          "$ref": "#/$defs/c233_object"
        },
        {
          "$ref": "#/$defs/c234_object"
        }
      ]
    },
    "c228_ReadonlyArray": {
      "type": "array",
      "items": {
        "$ref": "#/$defs/c229_WorkflowImageInvocationInput"
      }
    },
    "c236_Readonly": {
      "type": "object",
      "properties": {
        "sourceNodeId": {
          "type": "string"
        },
        "edgeId": {
          "type": "string"
        },
        "runId": {
          "type": "string"
        },
        "artifactId": {
          "type": "string"
        },
        "assetId": {
          "type": "string"
        }
      },
      "required": [
        "sourceNodeId"
      ],
      "additionalProperties": false
    },
    "c237_object": {
      "type": "object",
      "properties": {
        "label": {
          "type": "string"
        },
        "labelMode": {
          "$ref": "#/$defs/c82_WorkflowGenerationNodeLabelMode"
        },
        "transferRecipe": {
          "$ref": "#/$defs/c83_Readonly"
        },
        "advancedOptions": {
          "$ref": "#/$defs/c203_Readonly"
        },
        "prompt": {
          "type": "string"
        },
        "providerProfileId": {
          "type": "string"
        },
        "modelConfigId": {
          "type": "string"
        },
        "aspectRatio": {
          "$ref": "#/$defs/c223_object"
        },
        "resolutionTier": {
          "$ref": "#/$defs/c224_object"
        },
        "size": {
          "type": "string"
        },
        "quality": {
          "$ref": "#/$defs/c225_object"
        },
        "outputFormat": {
          "$ref": "#/$defs/c226_object"
        },
        "count": {
          "type": "number"
        },
        "functionMode": {
          "$ref": "#/$defs/c227_object"
        },
        "invocationInputs": {
          "$ref": "#/$defs/c228_ReadonlyArray"
        },
        "imageReferenceAssets": {
          "$ref": "#/$defs/c94_ReadonlyArray"
        },
        "imageEditorSource": {
          "$ref": "#/$defs/c236_Readonly"
        },
        "editSizeOverride": {
          "type": "string"
        },
        "sourceAsset": {
          "$ref": "#/$defs/c102_WorkflowEmbeddedAsset"
        },
        "selection": {
          "$ref": "#/$defs/c197_Readonly"
        },
        "stale": {
          "type": "boolean"
        },
        "selectedRunId": {
          "type": "string"
        },
        "selectedOutputId": {
          "type": "string"
        }
      },
      "required": [
        "label",
        "providerProfileId",
        "modelConfigId",
        "size",
        "quality",
        "outputFormat",
        "count",
        "selectedRunId",
        "selectedOutputId"
      ],
      "additionalProperties": false
    },
    "c201_object": {
      "anyOf": [
        {
          "$ref": "#/$defs/c202_object"
        },
        {
          "$ref": "#/$defs/c237_object"
        }
      ]
    },
    "c79_object": {
      "anyOf": [
        {
          "$ref": "#/$defs/c80_WorkflowAudioGenerationNode"
        },
        {
          "$ref": "#/$defs/c103_WorkflowVideoGenerationNode"
        },
        {
          "$ref": "#/$defs/c200_WorkflowImageGenerationNode"
        }
      ]
    },
    "c239_WorkflowEdge": {
      "type": "object",
      "properties": {
        "id": {
          "type": "string"
        },
        "sourceNodeId": {
          "type": "string"
        },
        "sourceHandle": {
          "$ref": "#/$defs/c240_WorkflowSourceHandle"
        },
        "targetNodeId": {
          "type": "string"
        },
        "targetHandle": {
          "$ref": "#/$defs/c241_WorkflowTargetHandle"
        },
        "order": {
          "type": "number"
        },
        "inputRole": {
          "$ref": "#/$defs/c23_object"
        },
        "binding": {
          "$ref": "#/$defs/c24_object"
        }
      },
      "required": [
        "id",
        "sourceNodeId",
        "sourceHandle",
        "targetNodeId",
        "targetHandle",
        "order"
      ],
      "additionalProperties": false
    },
    "c240_WorkflowSourceHandle": {
      "anyOf": [
        {
          "const": "video"
        },
        {
          "const": "audio"
        },
        {
          "const": "silentVideo"
        },
        {
          "const": "separatedAudio"
        },
        {
          "const": "text"
        },
        {
          "const": "image"
        },
        {
          "const": "sequence"
        },
        {
          "type": "string"
        }
      ]
    },
    "c241_WorkflowTargetHandle": {
      "anyOf": [
        {
          "const": "prompt"
        },
        {
          "const": "referenceImages"
        },
        {
          "const": "referenceVideos"
        },
        {
          "const": "referenceAudios"
        },
        {
          "const": "shotInput"
        },
        {
          "const": "sequenceMedia"
        },
        {
          "const": "localMedia"
        },
        {
          "const": "sequencePicture"
        },
        {
          "const": "sequenceAudio"
        }
      ]
    },
    "c238_ReadonlyArray": {
      "type": "array",
      "items": {
        "$ref": "#/$defs/c239_WorkflowEdge"
      }
    },
    "c242_WorkflowVideoAssetNode": {
      "type": "object",
      "properties": {
        "id": {
          "type": "string"
        },
        "position": {
          "$ref": "#/$defs/c11_WorkflowPosition"
        },
        "groupId": {
          "type": "string"
        },
        "importedSelection": {
          "$ref": "#/$defs/c5_WorkflowImportedSelection"
        },
        "type": {
          "const": "video_asset"
        },
        "data": {
          "$ref": "#/$defs/c75_WorkflowAssetNodeData"
        },
        "materialOrigin": {
          "$ref": "#/$defs/c78_Readonly"
        }
      },
      "required": [
        "id",
        "position",
        "type",
        "data"
      ],
      "additionalProperties": false
    },
    "c243_WorkflowAudioAssetNode": {
      "type": "object",
      "properties": {
        "id": {
          "type": "string"
        },
        "position": {
          "$ref": "#/$defs/c11_WorkflowPosition"
        },
        "groupId": {
          "type": "string"
        },
        "importedSelection": {
          "$ref": "#/$defs/c5_WorkflowImportedSelection"
        },
        "type": {
          "const": "audio_asset"
        },
        "data": {
          "$ref": "#/$defs/c75_WorkflowAssetNodeData"
        },
        "materialOrigin": {
          "$ref": "#/$defs/c78_Readonly"
        }
      },
      "required": [
        "id",
        "position",
        "type",
        "data"
      ],
      "additionalProperties": false
    },
    "c244_WorkflowPromptNode": {
      "type": "object",
      "properties": {
        "id": {
          "type": "string"
        },
        "position": {
          "$ref": "#/$defs/c11_WorkflowPosition"
        },
        "groupId": {
          "type": "string"
        },
        "importedSelection": {
          "$ref": "#/$defs/c5_WorkflowImportedSelection"
        },
        "type": {
          "const": "prompt"
        },
        "data": {
          "$ref": "#/$defs/c245___type"
        }
      },
      "required": [
        "id",
        "position",
        "type",
        "data"
      ],
      "additionalProperties": false
    },
    "c245___type": {
      "type": "object",
      "properties": {
        "plugin": {
          "$ref": "#/$defs/c246_WorkflowPluginData"
        },
        "label": {
          "type": "string"
        },
        "text": {
          "type": "string"
        }
      },
      "required": [
        "label",
        "text"
      ],
      "additionalProperties": false
    },
    "c246_WorkflowPluginData": {
      "type": "object",
      "properties": {
        "pluginId": {
          "type": "string"
        },
        "nodeId": {
          "type": "string"
        },
        "version": {
          "type": "number"
        },
        "fields": {
          "$ref": "#/$defs/c247_Record"
        },
        "assets": {
          "$ref": "#/$defs/c248_Array"
        }
      },
      "required": [
        "pluginId",
        "nodeId",
        "version",
        "fields",
        "assets"
      ],
      "additionalProperties": false
    },
    "c247_Record": {
      "type": "object",
      "properties": {},
      "required": [],
      "additionalProperties": {
        "type": "string"
      }
    },
    "c249___type": {
      "type": "object",
      "properties": {
        "contentId": {
          "type": "string"
        },
        "version": {
          "type": "number"
        },
        "sha256": {
          "type": "string"
        }
      },
      "required": [
        "contentId",
        "version",
        "sha256"
      ],
      "additionalProperties": false
    },
    "c248_Array": {
      "type": "array",
      "items": {
        "$ref": "#/$defs/c249___type"
      }
    },
    "c250_WorkflowTextGenerationNode": {
      "type": "object",
      "properties": {
        "id": {
          "type": "string"
        },
        "position": {
          "$ref": "#/$defs/c251___type"
        },
        "groupId": {
          "type": "string"
        },
        "importedSelection": {
          "$ref": "#/$defs/c5_WorkflowImportedSelection"
        },
        "type": {
          "const": "text_generation"
        },
        "data": {
          "$ref": "#/$defs/c252_object"
        }
      },
      "required": [
        "id",
        "position",
        "type",
        "data"
      ],
      "additionalProperties": false
    },
    "c251___type": {
      "type": "object",
      "properties": {
        "x": {
          "type": "number"
        },
        "y": {
          "type": "number"
        }
      },
      "required": [
        "x",
        "y"
      ],
      "additionalProperties": false
    },
    "c252_object": {
      "type": "object",
      "properties": {
        "label": {
          "type": "string"
        },
        "labelMode": {
          "$ref": "#/$defs/c82_WorkflowGenerationNodeLabelMode"
        },
        "prompt": {
          "type": "string"
        },
        "documentText": {
          "type": "string"
        },
        "documentGuard": {
          "$ref": "#/$defs/c253_Readonly"
        },
        "generationPrompt": {
          "type": "string"
        },
        "includeDocumentContext": {
          "type": "boolean"
        },
        "remoteConversationReceipt": {
          "type": "string"
        },
        "attachments": {
          "$ref": "#/$defs/c255_ReadonlyArray"
        },
        "videoContextProcessing": {
          "$ref": "#/$defs/c264_Readonly"
        },
        "audioContextProcessing": {
          "$ref": "#/$defs/c267_Readonly"
        },
        "modelConfigId": {
          "type": "string"
        },
        "providerId": {
          "type": "string"
        },
        "model": {
          "type": "string"
        },
        "temperature": {
          "type": "number"
        },
        "maxTokens": {
          "type": "number"
        },
        "output": {
          "type": "string"
        }
      },
      "required": [
        "label",
        "prompt",
        "providerId",
        "model",
        "temperature",
        "maxTokens"
      ],
      "additionalProperties": false
    },
    "c253_Readonly": {
      "type": "object",
      "properties": {
        "instanceId": {
          "type": "string"
        },
        "bodyRevision": {
          "type": "number"
        },
        "appliedGeneration": {
          "$ref": "#/$defs/c254_Readonly"
        }
      },
      "required": [
        "instanceId",
        "bodyRevision"
      ],
      "additionalProperties": false
    },
    "c254_Readonly": {
      "type": "object",
      "properties": {
        "runId": {
          "type": "string"
        },
        "artifactId": {
          "type": "string"
        }
      },
      "required": [
        "runId",
        "artifactId"
      ],
      "additionalProperties": false
    },
    "c257_Readonly": {
      "type": "object",
      "properties": {
        "kind": {
          "const": "image"
        },
        "inputId": {
          "type": "string"
        },
        "contentHash": {
          "type": "string"
        },
        "contentIdentity": {
          "type": "string"
        },
        "name": {
          "type": "string"
        },
        "mimeType": {
          "$ref": "#/$defs/c235_object"
        },
        "width": {
          "type": "number"
        },
        "height": {
          "type": "number"
        },
        "sizeBytes": {
          "type": "number"
        }
      },
      "required": [
        "kind",
        "inputId",
        "contentHash",
        "contentIdentity",
        "mimeType",
        "width",
        "height",
        "sizeBytes"
      ],
      "additionalProperties": false
    },
    "c258_Readonly": {
      "type": "object",
      "properties": {
        "kind": {
          "const": "markdown"
        },
        "inputId": {
          "type": "string"
        },
        "contentHash": {
          "type": "string"
        },
        "contentIdentity": {
          "type": "string"
        },
        "name": {
          "type": "string"
        },
        "sizeBytes": {
          "type": "number"
        },
        "characterCount": {
          "type": "number"
        }
      },
      "required": [
        "kind",
        "inputId",
        "contentHash",
        "contentIdentity",
        "name",
        "sizeBytes",
        "characterCount"
      ],
      "additionalProperties": false
    },
    "c259_Readonly": {
      "type": "object",
      "properties": {
        "kind": {
          "const": "document"
        },
        "inputId": {
          "type": "string"
        },
        "contentHash": {
          "type": "string"
        },
        "contentIdentity": {
          "type": "string"
        },
        "name": {
          "type": "string"
        },
        "format": {
          "$ref": "#/$defs/c260_object"
        },
        "mimeType": {
          "type": "string"
        },
        "sizeBytes": {
          "type": "number"
        },
        "characterCount": {
          "type": "number"
        },
        "processing": {
          "$ref": "#/$defs/c261_object"
        },
        "pageCount": {
          "type": "number"
        }
      },
      "required": [
        "kind",
        "inputId",
        "contentHash",
        "contentIdentity",
        "name",
        "format",
        "mimeType",
        "sizeBytes",
        "characterCount",
        "processing"
      ],
      "additionalProperties": false
    },
    "c260_object": {
      "anyOf": [
        {
          "const": "markdown"
        },
        {
          "const": "txt"
        },
        {
          "const": "md"
        },
        {
          "const": "doc"
        },
        {
          "const": "docx"
        },
        {
          "const": "pdf"
        },
        {
          "const": "xlsx"
        },
        {
          "const": "csv"
        },
        {
          "const": "tsv"
        }
      ]
    },
    "c261_object": {
      "anyOf": [
        {
          "const": "text-extraction"
        },
        {
          "const": "pdf-pages"
        }
      ]
    },
    "c262_Readonly": {
      "type": "object",
      "properties": {
        "kind": {
          "const": "video"
        },
        "inputId": {
          "type": "string"
        },
        "contentHash": {
          "type": "string"
        },
        "contentIdentity": {
          "type": "string"
        },
        "name": {
          "type": "string"
        },
        "mimeType": {
          "$ref": "#/$defs/c263_object"
        },
        "sizeBytes": {
          "type": "number"
        },
        "durationSeconds": {
          "type": "number"
        },
        "width": {
          "type": "number"
        },
        "height": {
          "type": "number"
        },
        "processing": {
          "$ref": "#/$defs/c264_Readonly"
        }
      },
      "required": [
        "kind",
        "inputId",
        "contentHash",
        "contentIdentity",
        "name",
        "mimeType",
        "sizeBytes",
        "durationSeconds",
        "processing"
      ],
      "additionalProperties": false
    },
    "c263_object": {
      "anyOf": [
        {
          "const": "video/mp4"
        },
        {
          "const": "video/webm"
        },
        {
          "const": "video/quicktime"
        }
      ]
    },
    "c264_Readonly": {
      "type": "object",
      "properties": {
        "mode": {
          "$ref": "#/$defs/c265_object"
        },
        "startSeconds": {
          "type": "number"
        },
        "endSeconds": {
          "type": "number"
        },
        "maxFrames": {
          "type": "number"
        }
      },
      "required": [
        "mode",
        "startSeconds",
        "endSeconds",
        "maxFrames"
      ],
      "additionalProperties": false
    },
    "c265_object": {
      "anyOf": [
        {
          "const": "native"
        },
        {
          "const": "frame-analysis"
        }
      ]
    },
    "c266_Readonly": {
      "type": "object",
      "properties": {
        "kind": {
          "const": "audio"
        },
        "inputId": {
          "type": "string"
        },
        "contentHash": {
          "type": "string"
        },
        "contentIdentity": {
          "type": "string"
        },
        "name": {
          "type": "string"
        },
        "mimeType": {
          "type": "string"
        },
        "sizeBytes": {
          "type": "number"
        },
        "durationSeconds": {
          "type": "number"
        },
        "processing": {
          "$ref": "#/$defs/c267_Readonly"
        }
      },
      "required": [
        "kind",
        "inputId",
        "contentHash",
        "contentIdentity",
        "name",
        "mimeType",
        "sizeBytes",
        "processing"
      ],
      "additionalProperties": false
    },
    "c267_Readonly": {
      "type": "object",
      "properties": {
        "mode": {
          "$ref": "#/$defs/c268_object"
        },
        "transcriptionModelConfigId": {
          "type": "string"
        }
      },
      "required": [
        "mode"
      ],
      "additionalProperties": false
    },
    "c268_object": {
      "anyOf": [
        {
          "const": "native"
        },
        {
          "const": "transcription-required"
        }
      ]
    },
    "c256_WorkflowTextGenerationAttachment": {
      "anyOf": [
        {
          "$ref": "#/$defs/c257_Readonly"
        },
        {
          "$ref": "#/$defs/c258_Readonly"
        },
        {
          "$ref": "#/$defs/c259_Readonly"
        },
        {
          "$ref": "#/$defs/c262_Readonly"
        },
        {
          "$ref": "#/$defs/c266_Readonly"
        }
      ]
    },
    "c255_ReadonlyArray": {
      "type": "array",
      "items": {
        "$ref": "#/$defs/c256_WorkflowTextGenerationAttachment"
      }
    },
    "c269_WorkflowAudioResultNode": {
      "type": "object",
      "properties": {
        "id": {
          "type": "string"
        },
        "position": {
          "$ref": "#/$defs/c11_WorkflowPosition"
        },
        "groupId": {
          "type": "string"
        },
        "importedSelection": {
          "$ref": "#/$defs/c5_WorkflowImportedSelection"
        },
        "type": {
          "const": "audio_result"
        },
        "data": {
          "$ref": "#/$defs/c270___type"
        }
      },
      "required": [
        "id",
        "position",
        "type",
        "data"
      ],
      "additionalProperties": false
    },
    "c270___type": {
      "type": "object",
      "properties": {
        "name": {
          "type": "string"
        },
        "binding": {
          "$ref": "#/$defs/c271_Readonly"
        }
      },
      "required": [
        "name",
        "binding"
      ],
      "additionalProperties": false
    },
    "c271_Readonly": {
      "type": "object",
      "properties": {
        "mode": {
          "const": "pinned"
        },
        "sourceNodeId": {
          "type": "string"
        },
        "runId": {
          "type": "string"
        },
        "artifactId": {
          "type": "string"
        }
      },
      "required": [
        "mode",
        "sourceNodeId",
        "runId",
        "artifactId"
      ],
      "additionalProperties": false
    },
    "c272_WorkflowVideoResultNode": {
      "type": "object",
      "properties": {
        "id": {
          "type": "string"
        },
        "position": {
          "$ref": "#/$defs/c11_WorkflowPosition"
        },
        "groupId": {
          "type": "string"
        },
        "importedSelection": {
          "$ref": "#/$defs/c5_WorkflowImportedSelection"
        },
        "type": {
          "const": "video_result"
        },
        "data": {
          "$ref": "#/$defs/c273___type"
        }
      },
      "required": [
        "id",
        "position",
        "type",
        "data"
      ],
      "additionalProperties": false
    },
    "c273___type": {
      "type": "object",
      "properties": {
        "name": {
          "type": "string"
        },
        "source": {
          "$ref": "#/$defs/c274_VideoArtifactSource"
        },
        "snapshot": {
          "$ref": "#/$defs/c277_WorkflowRunOutput"
        }
      },
      "required": [
        "name",
        "source",
        "snapshot"
      ],
      "additionalProperties": false
    },
    "c275___type": {
      "type": "object",
      "properties": {
        "kind": {
          "const": "node_run"
        },
        "workflowId": {
          "type": "string"
        },
        "runId": {
          "type": "string"
        }
      },
      "required": [
        "kind",
        "workflowId",
        "runId"
      ],
      "additionalProperties": false
    },
    "c276___type": {
      "type": "object",
      "properties": {
        "kind": {
          "const": "video_task"
        },
        "taskId": {
          "type": "string"
        }
      },
      "required": [
        "kind",
        "taskId"
      ],
      "additionalProperties": false
    },
    "c274_VideoArtifactSource": {
      "anyOf": [
        {
          "$ref": "#/$defs/c275___type"
        },
        {
          "$ref": "#/$defs/c276___type"
        }
      ]
    },
    "c277_WorkflowRunOutput": {
      "type": "object",
      "properties": {
        "availability": {
          "$ref": "#/$defs/c278_object"
        },
        "videoUrl": {
          "type": "string"
        },
        "lastFrameUrl": {
          "type": "string"
        },
        "usage": {
          "$ref": "#/$defs/c279_VideoTaskUsage"
        },
        "createdAt": {
          "type": "string"
        }
      },
      "required": [
        "availability",
        "createdAt"
      ],
      "additionalProperties": false
    },
    "c278_object": {
      "anyOf": [
        {
          "const": "missing"
        },
        {
          "const": "available"
        },
        {
          "const": "remote_expired"
        }
      ]
    },
    "c279_VideoTaskUsage": {
      "type": "object",
      "properties": {
        "totalTokens": {
          "type": "number"
        },
        "completionTokens": {
          "type": "number"
        },
        "toolUsage": {
          "$ref": "#/$defs/c280___type"
        }
      },
      "required": [],
      "additionalProperties": false
    },
    "c280___type": {
      "type": "object",
      "properties": {
        "webSearch": {
          "type": "number"
        }
      },
      "required": [],
      "additionalProperties": false
    },
    "c281_WorkflowImageResultNode": {
      "type": "object",
      "properties": {
        "id": {
          "type": "string"
        },
        "position": {
          "$ref": "#/$defs/c11_WorkflowPosition"
        },
        "groupId": {
          "type": "string"
        },
        "importedSelection": {
          "$ref": "#/$defs/c5_WorkflowImportedSelection"
        },
        "type": {
          "const": "image_result"
        },
        "data": {
          "$ref": "#/$defs/c282_object"
        }
      },
      "required": [
        "id",
        "position",
        "type",
        "data"
      ],
      "additionalProperties": false
    },
    "c283___type": {
      "type": "object",
      "properties": {
        "name": {
          "type": "string"
        },
        "binding": {
          "$ref": "#/$defs/c284_Readonly"
        }
      },
      "required": [
        "name",
        "binding"
      ],
      "additionalProperties": false
    },
    "c284_Readonly": {
      "type": "object",
      "properties": {
        "mode": {
          "const": "pinned"
        },
        "sourceNodeId": {
          "type": "string"
        },
        "runId": {
          "type": "string"
        },
        "artifactId": {
          "type": "string"
        }
      },
      "required": [
        "mode",
        "sourceNodeId",
        "runId",
        "artifactId"
      ],
      "additionalProperties": false
    },
    "c285___type": {
      "type": "object",
      "properties": {
        "name": {
          "type": "string"
        },
        "source": {
          "$ref": "#/$defs/c286_WorkflowImageArtifactSource"
        },
        "snapshot": {
          "$ref": "#/$defs/c289_Readonly"
        }
      },
      "required": [
        "name",
        "source",
        "snapshot"
      ],
      "additionalProperties": false
    },
    "c287_Readonly": {
      "type": "object",
      "properties": {
        "kind": {
          "const": "image_node_run"
        },
        "workflowId": {
          "type": "string"
        },
        "runId": {
          "type": "string"
        },
        "outputId": {
          "type": "string"
        },
        "artifactId": {
          "type": "string"
        }
      },
      "required": [
        "kind",
        "workflowId",
        "runId",
        "outputId",
        "artifactId"
      ],
      "additionalProperties": false
    },
    "c288_Readonly": {
      "type": "object",
      "properties": {
        "kind": {
          "const": "image_artifact"
        },
        "artifactId": {
          "type": "string"
        }
      },
      "required": [
        "kind",
        "artifactId"
      ],
      "additionalProperties": false
    },
    "c286_WorkflowImageArtifactSource": {
      "anyOf": [
        {
          "$ref": "#/$defs/c287_Readonly"
        },
        {
          "$ref": "#/$defs/c288_Readonly"
        }
      ]
    },
    "c289_Readonly": {
      "type": "object",
      "properties": {
        "id": {
          "type": "string"
        },
        "taskId": {
          "type": "string"
        },
        "outputId": {
          "type": "string"
        },
        "outputIndex": {
          "type": "number"
        },
        "fileUrl": {
          "type": "string"
        },
        "mimeType": {
          "$ref": "#/$defs/c235_object"
        },
        "width": {
          "type": "number"
        },
        "height": {
          "type": "number"
        },
        "sizeBytes": {
          "type": "number"
        },
        "source": {
          "$ref": "#/$defs/c290_object"
        },
        "contentHash": {
          "type": "string"
        },
        "contentIdentity": {
          "type": "string"
        },
        "revisedPrompt": {
          "type": "string"
        },
        "promotions": {
          "$ref": "#/$defs/c291_ReadonlyArray"
        },
        "createdAt": {
          "type": "string"
        }
      },
      "required": [
        "id",
        "taskId",
        "outputId",
        "outputIndex",
        "fileUrl",
        "mimeType",
        "sizeBytes",
        "source",
        "promotions",
        "createdAt"
      ],
      "additionalProperties": false
    },
    "c290_object": {
      "anyOf": [
        {
          "const": "provider_url"
        },
        {
          "const": "provider_base64"
        }
      ]
    },
    "c292_Readonly": {
      "type": "object",
      "properties": {
        "targetKind": {
          "$ref": "#/$defs/c293_object"
        },
        "status": {
          "$ref": "#/$defs/c294_object"
        },
        "updatedAt": {
          "type": "string"
        },
        "userMessage": {
          "type": "string"
        }
      },
      "required": [
        "targetKind",
        "status",
        "updatedAt"
      ],
      "additionalProperties": false
    },
    "c293_object": {
      "anyOf": [
        {
          "const": "public_url"
        },
        {
          "const": "seedance_asset"
        }
      ]
    },
    "c294_object": {
      "anyOf": [
        {
          "const": "processing"
        },
        {
          "const": "pending"
        },
        {
          "const": "uploading"
        },
        {
          "const": "ready"
        },
        {
          "const": "failed"
        }
      ]
    },
    "c291_ReadonlyArray": {
      "type": "array",
      "items": {
        "$ref": "#/$defs/c292_Readonly"
      }
    },
    "c282_object": {
      "anyOf": [
        {
          "$ref": "#/$defs/c283___type"
        },
        {
          "$ref": "#/$defs/c285___type"
        }
      ]
    },
    "c295_AgentVideoNode": {
      "type": "object",
      "properties": {
        "id": {
          "type": "string"
        },
        "position": {
          "$ref": "#/$defs/c11_WorkflowPosition"
        },
        "type": {
          "const": "video_generation"
        },
        "importedSelection": {
          "$ref": "#/$defs/c5_WorkflowImportedSelection"
        },
        "groupId": {
          "type": "string"
        },
        "data": {
          "$ref": "#/$defs/c296_object"
        }
      },
      "required": [
        "id",
        "position",
        "type",
        "data"
      ],
      "additionalProperties": false
    },
    "c296_object": {
      "type": "object",
      "properties": {
        "prompt": {
          "type": "string"
        },
        "model": {
          "type": "string"
        },
        "modelConfigId": {
          "type": "string"
        },
        "resolution": {
          "$ref": "#/$defs/c178_VideoResolution"
        },
        "generateAudio": {
          "type": "boolean"
        },
        "seed": {
          "$ref": "#/$defs/c179_object"
        },
        "storyboardInput": {
          "$ref": "#/$defs/c167_Readonly"
        },
        "label": {
          "type": "string"
        },
        "labelMode": {
          "$ref": "#/$defs/c82_WorkflowGenerationNodeLabelMode"
        },
        "transferRecipe": {
          "$ref": "#/$defs/c83_Readonly"
        },
        "officialRegistrations": {
          "$ref": "#/$defs/c105_ReadonlyArray"
        },
        "minimax": {
          "$ref": "#/$defs/c109_Readonly"
        },
        "kling": {
          "$ref": "#/$defs/c112_Readonly"
        },
        "providerResources": {
          "$ref": "#/$defs/c119_ReadonlyArray"
        },
        "bailian": {
          "$ref": "#/$defs/c121_Readonly"
        },
        "draft": {
          "type": "boolean"
        },
        "avatar": {
          "$ref": "#/$defs/c149_Readonly"
        },
        "lipSync": {
          "$ref": "#/$defs/c150_Readonly"
        },
        "motionControl": {
          "$ref": "#/$defs/c151_Readonly"
        },
        "annotationPrompt": {
          "$ref": "#/$defs/c152_Readonly"
        },
        "annotationDocument": {
          "$ref": "#/$defs/c155_Readonly"
        },
        "attachments": {
          "$ref": "#/$defs/c156_ReadonlyArray"
        },
        "outputFormat": {
          "$ref": "#/$defs/c160_object"
        },
        "primarySource": {
          "$ref": "#/$defs/c161_VideoPrimarySourceIdentity"
        },
        "editRange": {
          "$ref": "#/$defs/c166_Readonly"
        },
        "requiredCapability": {
          "const": "text-to-video"
        },
        "provider": {
          "$ref": "#/$defs/c180_VideoProviderType"
        },
        "ratio": {
          "$ref": "#/$defs/c181_VideoRatio"
        },
        "duration": {
          "type": "number"
        },
        "enableWebSearch": {
          "type": "boolean"
        },
        "watermark": {
          "type": "boolean"
        },
        "returnLastFrame": {
          "type": "boolean"
        },
        "primarySourceNodeId": {
          "type": "string"
        },
        "operationReferenceAssets": {
          "$ref": "#/$defs/c94_ReadonlyArray"
        },
        "videoOperationDrafts": {
          "$ref": "#/$defs/c191_Partial"
        },
        "videoOperationSourceDrafts": {
          "$ref": "#/$defs/c193_Record"
        },
        "sourceAsset": {
          "$ref": "#/$defs/c102_WorkflowEmbeddedAsset"
        },
        "selectedRunId": {
          "type": "string"
        },
        "selection": {
          "$ref": "#/$defs/c197_Readonly"
        },
        "stale": {
          "type": "boolean"
        },
        "functionMode": {
          "$ref": "#/$defs/c297_object"
        },
        "generationMode": {
          "$ref": "#/$defs/c298_object"
        }
      },
      "required": [
        "resolution",
        "generateAudio",
        "label",
        "ratio",
        "duration",
        "enableWebSearch",
        "watermark",
        "returnLastFrame"
      ],
      "additionalProperties": false
    },
    "c297_object": {
      "anyOf": [
        {
          "const": "generate"
        },
        {
          "const": "video_editor"
        }
      ]
    },
    "c298_object": {
      "anyOf": [
        {
          "const": "reference"
        },
        {
          "const": "edit"
        }
      ]
    },
    "c299_NativeEmptyTimeline": {
      "type": "object",
      "properties": {
        "id": {
          "type": "string"
        },
        "position": {
          "$ref": "#/$defs/c11_WorkflowPosition"
        },
        "type": {
          "const": "edit_sequence"
        },
        "importedSelection": {
          "$ref": "#/$defs/c5_WorkflowImportedSelection"
        },
        "groupId": {
          "type": "string"
        },
        "data": {
          "$ref": "#/$defs/c300___type"
        }
      },
      "required": [
        "id",
        "position",
        "type",
        "data"
      ],
      "additionalProperties": false
    },
    "c300___type": {
      "type": "object",
      "properties": {
        "name": {
          "type": "string"
        },
        "sequence": {
          "$ref": "#/$defs/c301___type"
        }
      },
      "required": [
        "name",
        "sequence"
      ],
      "additionalProperties": false
    },
    "c301___type": {
      "type": "object",
      "properties": {
        "id": {
          "type": "string"
        },
        "revision": {
          "$ref": "#/$defs/c302_object"
        },
        "tracks": {
          "$ref": "#/$defs/c303_ReadonlyArray"
        }
      },
      "required": [
        "id",
        "revision",
        "tracks"
      ],
      "additionalProperties": false
    },
    "c302_object": {
      "anyOf": [
        {
          "const": 0
        },
        {
          "const": 1
        }
      ]
    },
    "c304___type": {
      "type": "object",
      "properties": {
        "id": {
          "type": "string"
        },
        "kind": {
          "$ref": "#/$defs/c305_object"
        },
        "clips": {
          "$ref": "#/$defs/c306_object"
        }
      },
      "required": [
        "id",
        "kind",
        "clips"
      ],
      "additionalProperties": false
    },
    "c305_object": {
      "anyOf": [
        {
          "const": "video"
        },
        {
          "const": "audio"
        }
      ]
    },
    "c306_object": {
      "type": "array",
      "items": false,
      "maxItems": 0
    },
    "c303_ReadonlyArray": {
      "type": "array",
      "items": {
        "$ref": "#/$defs/c304___type"
      }
    },
    "c34_object": {
      "anyOf": [
        {
          "$ref": "#/$defs/c35_WorkflowLocalMediaRecipeNode"
        },
        {
          "$ref": "#/$defs/c48_WorkflowStoryboardSourceNode"
        },
        {
          "$ref": "#/$defs/c53_WorkflowCompatibilityNode"
        },
        {
          "$ref": "#/$defs/c69_WorkflowImportedResultNode"
        },
        {
          "$ref": "#/$defs/c74_WorkflowImageAssetNode"
        },
        {
          "$ref": "#/$defs/c242_WorkflowVideoAssetNode"
        },
        {
          "$ref": "#/$defs/c243_WorkflowAudioAssetNode"
        },
        {
          "$ref": "#/$defs/c244_WorkflowPromptNode"
        },
        {
          "$ref": "#/$defs/c250_WorkflowTextGenerationNode"
        },
        {
          "$ref": "#/$defs/c80_WorkflowAudioGenerationNode"
        },
        {
          "$ref": "#/$defs/c269_WorkflowAudioResultNode"
        },
        {
          "$ref": "#/$defs/c272_WorkflowVideoResultNode"
        },
        {
          "$ref": "#/$defs/c200_WorkflowImageGenerationNode"
        },
        {
          "$ref": "#/$defs/c281_WorkflowImageResultNode"
        },
        {
          "$ref": "#/$defs/c295_AgentVideoNode"
        },
        {
          "$ref": "#/$defs/c299_NativeEmptyTimeline"
        }
      ]
    },
    "c33_ReadonlyArray": {
      "type": "array",
      "items": {
        "$ref": "#/$defs/c34_object"
      }
    },
    "c307_object": {
      "type": "object",
      "properties": {
        "type": {
          "const": "restore_nodes"
        },
        "insertAt": {
          "type": "number"
        },
        "nodes": {
          "$ref": "#/$defs/c308_ReadonlyArray"
        }
      },
      "required": [
        "type",
        "nodes"
      ],
      "additionalProperties": false
    },
    "c309_AgentCanvasNode": {
      "anyOf": [
        {
          "$ref": "#/$defs/c35_WorkflowLocalMediaRecipeNode"
        },
        {
          "$ref": "#/$defs/c48_WorkflowStoryboardSourceNode"
        },
        {
          "$ref": "#/$defs/c53_WorkflowCompatibilityNode"
        },
        {
          "$ref": "#/$defs/c69_WorkflowImportedResultNode"
        },
        {
          "$ref": "#/$defs/c74_WorkflowImageAssetNode"
        },
        {
          "$ref": "#/$defs/c242_WorkflowVideoAssetNode"
        },
        {
          "$ref": "#/$defs/c243_WorkflowAudioAssetNode"
        },
        {
          "$ref": "#/$defs/c244_WorkflowPromptNode"
        },
        {
          "$ref": "#/$defs/c250_WorkflowTextGenerationNode"
        },
        {
          "$ref": "#/$defs/c80_WorkflowAudioGenerationNode"
        },
        {
          "$ref": "#/$defs/c269_WorkflowAudioResultNode"
        },
        {
          "$ref": "#/$defs/c272_WorkflowVideoResultNode"
        },
        {
          "$ref": "#/$defs/c200_WorkflowImageGenerationNode"
        },
        {
          "$ref": "#/$defs/c281_WorkflowImageResultNode"
        },
        {
          "$ref": "#/$defs/c295_AgentVideoNode"
        }
      ]
    },
    "c308_ReadonlyArray": {
      "type": "array",
      "items": {
        "$ref": "#/$defs/c309_AgentCanvasNode"
      }
    },
    "c310_object": {
      "type": "object",
      "properties": {
        "type": {
          "const": "replace_nodes"
        },
        "nodes": {
          "$ref": "#/$defs/c308_ReadonlyArray"
        }
      },
      "required": [
        "type",
        "nodes"
      ],
      "additionalProperties": false
    },
    "c311_object": {
      "type": "object",
      "properties": {
        "type": {
          "const": "connect_edges"
        },
        "insertAt": {
          "type": "number"
        },
        "edges": {
          "$ref": "#/$defs/c18_ReadonlyArray"
        }
      },
      "required": [
        "type",
        "edges"
      ],
      "additionalProperties": false
    },
    "c312_object": {
      "type": "object",
      "properties": {
        "type": {
          "const": "replace_edges"
        },
        "edges": {
          "$ref": "#/$defs/c18_ReadonlyArray"
        }
      },
      "required": [
        "type",
        "edges"
      ],
      "additionalProperties": false
    },
    "c1_object": {
      "anyOf": [
        {
          "$ref": "#/$defs/c2_Readonly"
        },
        {
          "$ref": "#/$defs/c7_Readonly"
        },
        {
          "$ref": "#/$defs/c9_Readonly"
        },
        {
          "$ref": "#/$defs/c12_Readonly"
        },
        {
          "$ref": "#/$defs/c13_Readonly"
        },
        {
          "$ref": "#/$defs/c17_object"
        },
        {
          "$ref": "#/$defs/c32_object"
        },
        {
          "$ref": "#/$defs/c307_object"
        },
        {
          "$ref": "#/$defs/c310_object"
        },
        {
          "$ref": "#/$defs/c311_object"
        },
        {
          "$ref": "#/$defs/c312_object"
        }
      ]
    },
    "c0_ReadonlyArray": {
      "type": "array",
      "items": {
        "$ref": "#/$defs/c1_object"
      }
    }
  }
} as const

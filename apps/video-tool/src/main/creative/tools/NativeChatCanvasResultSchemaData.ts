// Generated from NativeChatCanvasOutputTypes.ts. Run node scripts/generate-native-output-schemas.mjs.
export const nativeChatCanvasSchemaData = {
  "schemas": {
    "canvas_read": {
      "$ref": "#/$defs/n0_WorkflowOutput"
    },
    "canvas_create_nodes": {
      "$ref": "#/$defs/n304_CanvasResult"
    },
    "canvas_prepare_mask_edit": {
      "$ref": "#/$defs/n304_CanvasResult"
    },
    "canvas_apply": {
      "$ref": "#/$defs/n304_CanvasResult"
    },
    "canvas_undo": {
      "$ref": "#/$defs/n304_CanvasResult"
    },
    "canvas_redo": {
      "$ref": "#/$defs/n304_CanvasResult"
    },
    "canvas_sequence_create": {
      "$ref": "#/$defs/n304_CanvasResult"
    },
    "canvas_sequence_patch": {
      "$ref": "#/$defs/n304_CanvasResult"
    },
    "canvas_render_sequence": {
      "$ref": "#/$defs/n307_NativeCanvasRenderReceipt"
    },
    "canvas_render_sequence_read": {
      "$ref": "#/$defs/n311_object"
    },
    "canvas_run_local_media_recipe": {
      "$ref": "#/$defs/n312_Readonly"
    },
    "canvas_run_local_media_recipe_read": {
      "$ref": "#/$defs/n321_object"
    },
    "canvas_preflight": {
      "$ref": "#/$defs/n322_Readonly"
    },
    "canvas_generate": {
      "$ref": "#/$defs/n325_NativeRunOutput"
    },
    "canvas_bind_asset": {
      "$ref": "#/$defs/n346_NativeCanvasAssetBindingResult"
    },
    "canvas_detach_asset": {
      "$ref": "#/$defs/n351_DetachCanvasAssetResult"
    },
    "generation_read": {
      "$ref": "#/$defs/n325_NativeRunOutput"
    },
    "generation_cancel": {
      "$ref": "#/$defs/n325_NativeRunOutput"
    },
    "project_create_task": {
      "$ref": "#/$defs/n355___type"
    },
    "project_list_tasks": {
      "$ref": "#/$defs/n356_Array"
    },
    "library_search": {
      "$ref": "#/$defs/n363_LibraryPageOutput"
    },
    "library_import": {
      "$ref": "#/$defs/n389_Readonly"
    },
    "library_text": {
      "$ref": "#/$defs/n372_LibraryEntryOutput"
    },
    "library_preview": {
      "$ref": "#/$defs/n395_LibraryPreviewOutput"
    },
    "library_export": {
      "$ref": "#/$defs/n399___type"
    },
    "library_prepare_asset": {
      "$ref": "#/$defs/n400_LibraryAssetOutput"
    },
    "library_mutate": {
      "$ref": "#/$defs/n408_Readonly"
    },
    "library_upload": {
      "$ref": "#/$defs/n389_Readonly"
    },
    "library_imports": {
      "$ref": "#/$defs/n409_Array"
    },
    "library_import_cancel": {
      "$ref": "#/$defs/n389_Readonly"
    },
    "template_search": {
      "$ref": "#/$defs/n410_TemplatePageOutput"
    },
    "template_read": {
      "$ref": "#/$defs/n416_TemplateDetailOutput"
    },
    "template_apply": {
      "$ref": "#/$defs/n451_Readonly"
    },
    "template_save_prepare": {
      "$ref": "#/$defs/n458_TemplateSaveOutput"
    },
    "template_save_commit": {
      "$ref": "#/$defs/n414_TemplateSummaryOutput"
    },
    "project_publish_canvas": {
      "$ref": "#/$defs/n471___type"
    },
    "project_canvas_export_prepare": {
      "$ref": "#/$defs/n472_Readonly"
    },
    "project_canvas_export": {
      "$ref": "#/$defs/n477___type"
    },
    "project_canvas_import_inspect": {
      "$ref": "#/$defs/n478_object"
    },
    "project_canvas_import_read": {
      "$ref": "#/$defs/n451_Readonly"
    },
    "models_available": {
      "$ref": "#/$defs/n479_Readonly"
    },
    "canvas_edit_project_read": {
      "$ref": "#/$defs/n584_Readonly"
    },
    "canvas_edit_project_patch": {
      "$ref": "#/$defs/n589_Readonly"
    },
    "canvas_edit_project_operation": {
      "$ref": "#/$defs/n591_object"
    }
  },
  "definitions": {
    "n0_WorkflowOutput": {
      "type": "object",
      "properties": {
        "id": {
          "type": "string"
        },
        "projectId": {
          "type": "string"
        },
        "name": {
          "type": "string"
        },
        "version": {
          "const": 1
        },
        "revision": {
          "type": "number"
        },
        "viewport": {
          "$ref": "#/$defs/n1_WorkflowViewport"
        },
        "nodes": {
          "$ref": "#/$defs/n2_Array"
        },
        "edges": {
          "$ref": "#/$defs/n300_Array"
        },
        "archivedEdges": {
          "$ref": "#/$defs/n300_Array"
        },
        "groups": {
          "$ref": "#/$defs/n301_Array"
        },
        "createdAt": {
          "type": "string"
        },
        "updatedAt": {
          "type": "string"
        }
      },
      "required": [
        "id",
        "projectId",
        "name",
        "version",
        "revision",
        "viewport",
        "nodes",
        "edges",
        "createdAt",
        "updatedAt"
      ],
      "additionalProperties": false
    },
    "n1_WorkflowViewport": {
      "type": "object",
      "properties": {
        "x": {
          "type": "number"
        },
        "y": {
          "type": "number"
        },
        "zoom": {
          "type": "number"
        }
      },
      "required": [
        "x",
        "y",
        "zoom"
      ],
      "additionalProperties": false
    },
    "n4_WorkflowDirectorSceneNode": {
      "type": "object",
      "properties": {
        "id": {
          "type": "string"
        },
        "position": {
          "$ref": "#/$defs/n5_WorkflowPosition"
        },
        "groupId": {
          "type": "string"
        },
        "importedSelection": {
          "$ref": "#/$defs/n6_WorkflowImportedSelection"
        },
        "type": {
          "const": "director_scene"
        },
        "data": {
          "$ref": "#/$defs/n8_WorkflowDocumentSourceData"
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
    "n5_WorkflowPosition": {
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
    "n6_WorkflowImportedSelection": {
      "type": "object",
      "properties": {
        "snapshotId": {
          "type": "string"
        },
        "outputId": {
          "type": "string"
        },
        "mode": {
          "$ref": "#/$defs/n7_object"
        }
      },
      "required": [
        "snapshotId",
        "outputId",
        "mode"
      ],
      "additionalProperties": false
    },
    "n7_object": {
      "anyOf": [
        {
          "const": "fallback"
        },
        {
          "const": "pinned"
        }
      ]
    },
    "n8_WorkflowDocumentSourceData": {
      "type": "object",
      "properties": {
        "documentId": {
          "type": "string"
        },
        "label": {
          "type": "string"
        },
        "sourceRevision": {
          "type": "number"
        }
      },
      "required": [
        "documentId",
        "label",
        "sourceRevision"
      ],
      "additionalProperties": false
    },
    "n9_WorkflowDirectorStageNode": {
      "type": "object",
      "properties": {
        "id": {
          "type": "string"
        },
        "position": {
          "$ref": "#/$defs/n5_WorkflowPosition"
        },
        "groupId": {
          "type": "string"
        },
        "importedSelection": {
          "$ref": "#/$defs/n6_WorkflowImportedSelection"
        },
        "type": {
          "const": "director_stage"
        },
        "data": {
          "$ref": "#/$defs/n8_WorkflowDocumentSourceData"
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
    "n10_WorkflowAnimationSourceNode": {
      "type": "object",
      "properties": {
        "id": {
          "type": "string"
        },
        "position": {
          "$ref": "#/$defs/n5_WorkflowPosition"
        },
        "groupId": {
          "type": "string"
        },
        "importedSelection": {
          "$ref": "#/$defs/n6_WorkflowImportedSelection"
        },
        "type": {
          "const": "animation_source"
        },
        "data": {
          "$ref": "#/$defs/n8_WorkflowDocumentSourceData"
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
    "n11_WorkflowPhotoEditorSourceNode": {
      "type": "object",
      "properties": {
        "id": {
          "type": "string"
        },
        "position": {
          "$ref": "#/$defs/n5_WorkflowPosition"
        },
        "groupId": {
          "type": "string"
        },
        "importedSelection": {
          "$ref": "#/$defs/n6_WorkflowImportedSelection"
        },
        "type": {
          "const": "photocraft_source"
        },
        "data": {
          "$ref": "#/$defs/n8_WorkflowDocumentSourceData"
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
    "n12_WorkflowLocalMediaRecipeNode": {
      "type": "object",
      "properties": {
        "id": {
          "type": "string"
        },
        "position": {
          "$ref": "#/$defs/n5_WorkflowPosition"
        },
        "groupId": {
          "type": "string"
        },
        "importedSelection": {
          "$ref": "#/$defs/n6_WorkflowImportedSelection"
        },
        "type": {
          "const": "local_media_recipe"
        },
        "data": {
          "$ref": "#/$defs/n13___type"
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
    "n13___type": {
      "type": "object",
      "properties": {
        "name": {
          "type": "string"
        },
        "recipe": {
          "$ref": "#/$defs/n14_LocalMediaRecipe"
        }
      },
      "required": [
        "name",
        "recipe"
      ],
      "additionalProperties": false
    },
    "n15_object": {
      "type": "object",
      "properties": {
        "kind": {
          "const": "render_sequence"
        },
        "frameRate": {
          "$ref": "#/$defs/n16___type"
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
    "n16___type": {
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
    "n17___type": {
      "type": "object",
      "properties": {
        "kind": {
          "const": "extract_frame"
        },
        "frame": {
          "$ref": "#/$defs/n18_object"
        }
      },
      "required": [
        "kind",
        "frame"
      ],
      "additionalProperties": false
    },
    "n19___type": {
      "type": "object",
      "properties": {
        "mode": {
          "$ref": "#/$defs/n20_object"
        }
      },
      "required": [
        "mode"
      ],
      "additionalProperties": false
    },
    "n20_object": {
      "anyOf": [
        {
          "const": "first"
        },
        {
          "const": "last"
        }
      ]
    },
    "n21___type": {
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
    "n18_object": {
      "anyOf": [
        {
          "$ref": "#/$defs/n19___type"
        },
        {
          "$ref": "#/$defs/n21___type"
        }
      ]
    },
    "n22___type": {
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
    "n23_object": {
      "type": "object",
      "properties": {
        "kind": {
          "const": "crop_resize"
        },
        "crop": {
          "$ref": "#/$defs/n24_object"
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
    "n24_object": {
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
    "n14_LocalMediaRecipe": {
      "anyOf": [
        {
          "$ref": "#/$defs/n15_object"
        },
        {
          "$ref": "#/$defs/n17___type"
        },
        {
          "$ref": "#/$defs/n22___type"
        },
        {
          "$ref": "#/$defs/n23_object"
        }
      ]
    },
    "n25_WorkflowEditSequenceNode": {
      "type": "object",
      "properties": {
        "id": {
          "type": "string"
        },
        "position": {
          "$ref": "#/$defs/n5_WorkflowPosition"
        },
        "groupId": {
          "type": "string"
        },
        "importedSelection": {
          "$ref": "#/$defs/n6_WorkflowImportedSelection"
        },
        "type": {
          "const": "edit_sequence"
        },
        "data": {
          "$ref": "#/$defs/n26___type"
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
    "n26___type": {
      "type": "object",
      "properties": {
        "name": {
          "type": "string"
        },
        "sequence": {
          "$ref": "#/$defs/n27_Readonly"
        },
        "editProjectId": {
          "type": "string"
        }
      },
      "required": [
        "name",
        "sequence"
      ],
      "additionalProperties": false
    },
    "n27_Readonly": {
      "type": "object",
      "properties": {
        "id": {
          "type": "string"
        },
        "revision": {
          "type": "number"
        },
        "tracks": {
          "$ref": "#/$defs/n28_ReadonlyArray"
        },
        "version": {
          "const": 2
        },
        "settings": {
          "$ref": "#/$defs/n43_Readonly"
        }
      },
      "required": [
        "id",
        "revision",
        "tracks"
      ],
      "additionalProperties": false
    },
    "n29_Readonly": {
      "type": "object",
      "properties": {
        "id": {
          "type": "string"
        },
        "kind": {
          "$ref": "#/$defs/n30_object"
        },
        "clips": {
          "$ref": "#/$defs/n31_ReadonlyArray"
        },
        "cues": {
          "$ref": "#/$defs/n39_ReadonlyArray"
        },
        "locked": {
          "type": "boolean"
        },
        "hidden": {
          "type": "boolean"
        },
        "muted": {
          "type": "boolean"
        }
      },
      "required": [
        "id",
        "kind",
        "clips"
      ],
      "additionalProperties": false
    },
    "n30_object": {
      "anyOf": [
        {
          "const": "video"
        },
        {
          "const": "audio"
        },
        {
          "const": "subtitle"
        }
      ]
    },
    "n32_Readonly": {
      "type": "object",
      "properties": {
        "id": {
          "type": "string"
        },
        "source": {
          "$ref": "#/$defs/n33_Readonly"
        },
        "startMs": {
          "type": "number"
        },
        "inMs": {
          "type": "number"
        },
        "outMs": {
          "type": "number"
        },
        "muted": {
          "type": "boolean"
        },
        "transform": {
          "$ref": "#/$defs/n37_Readonly"
        },
        "gain": {
          "type": "number"
        },
        "fadeInMs": {
          "type": "number"
        },
        "fadeOutMs": {
          "type": "number"
        },
        "linkId": {
          "type": "string"
        },
        "audioOnly": {
          "const": true
        }
      },
      "required": [
        "id",
        "source",
        "startMs",
        "inMs",
        "outMs",
        "muted"
      ],
      "additionalProperties": false
    },
    "n33_Readonly": {
      "type": "object",
      "properties": {
        "nodeId": {
          "type": "string"
        },
        "assetId": {
          "type": "string"
        },
        "contentHash": {
          "type": "string"
        },
        "durationMs": {
          "type": "number"
        },
        "output": {
          "$ref": "#/$defs/n34_Readonly"
        },
        "archive": {
          "$ref": "#/$defs/n36_Readonly"
        }
      },
      "required": [
        "nodeId",
        "assetId",
        "contentHash",
        "durationMs"
      ],
      "additionalProperties": false
    },
    "n34_Readonly": {
      "type": "object",
      "properties": {
        "port": {
          "$ref": "#/$defs/n35_EditSequenceOutputPort"
        },
        "operationId": {
          "type": "string"
        }
      },
      "required": [
        "port",
        "operationId"
      ],
      "additionalProperties": false
    },
    "n35_EditSequenceOutputPort": {
      "anyOf": [
        {
          "const": "silentVideo"
        },
        {
          "const": "separatedAudio"
        }
      ]
    },
    "n36_Readonly": {
      "type": "object",
      "properties": {
        "packageId": {
          "type": "string"
        },
        "projectId": {
          "type": "string"
        },
        "workflowId": {
          "type": "string"
        },
        "nodeId": {
          "type": "string"
        }
      },
      "required": [
        "packageId",
        "projectId",
        "workflowId",
        "nodeId"
      ],
      "additionalProperties": false
    },
    "n37_Readonly": {
      "type": "object",
      "properties": {
        "x": {
          "type": "number"
        },
        "y": {
          "type": "number"
        },
        "scale": {
          "type": "number"
        },
        "rotation": {
          "type": "number"
        },
        "opacity": {
          "type": "number"
        },
        "crop": {
          "$ref": "#/$defs/n38_Readonly"
        }
      },
      "required": [
        "x",
        "y",
        "scale",
        "rotation",
        "opacity",
        "crop"
      ],
      "additionalProperties": false
    },
    "n38_Readonly": {
      "type": "object",
      "properties": {
        "left": {
          "type": "number"
        },
        "top": {
          "type": "number"
        },
        "right": {
          "type": "number"
        },
        "bottom": {
          "type": "number"
        }
      },
      "required": [
        "left",
        "top",
        "right",
        "bottom"
      ],
      "additionalProperties": false
    },
    "n31_ReadonlyArray": {
      "type": "array",
      "items": {
        "$ref": "#/$defs/n32_Readonly"
      }
    },
    "n40_Readonly": {
      "type": "object",
      "properties": {
        "id": {
          "type": "string"
        },
        "startMs": {
          "type": "number"
        },
        "endMs": {
          "type": "number"
        },
        "text": {
          "type": "string"
        },
        "style": {
          "$ref": "#/$defs/n41_Readonly"
        }
      },
      "required": [
        "id",
        "startMs",
        "endMs",
        "text"
      ],
      "additionalProperties": false
    },
    "n41_Readonly": {
      "type": "object",
      "properties": {
        "size": {
          "type": "number"
        },
        "color": {
          "type": "string"
        },
        "align": {
          "$ref": "#/$defs/n42_object"
        }
      },
      "required": [
        "size",
        "color",
        "align"
      ],
      "additionalProperties": false
    },
    "n42_object": {
      "anyOf": [
        {
          "const": "left"
        },
        {
          "const": "right"
        },
        {
          "const": "center"
        }
      ]
    },
    "n39_ReadonlyArray": {
      "type": "array",
      "items": {
        "$ref": "#/$defs/n40_Readonly"
      }
    },
    "n28_ReadonlyArray": {
      "type": "array",
      "items": {
        "$ref": "#/$defs/n29_Readonly"
      }
    },
    "n43_Readonly": {
      "type": "object",
      "properties": {
        "width": {
          "type": "number"
        },
        "height": {
          "type": "number"
        },
        "frameRate": {
          "$ref": "#/$defs/n44_Readonly"
        }
      },
      "required": [
        "width",
        "height",
        "frameRate"
      ],
      "additionalProperties": false
    },
    "n44_Readonly": {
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
    "n45_WorkflowStoryboardSourceNode": {
      "type": "object",
      "properties": {
        "id": {
          "type": "string"
        },
        "position": {
          "$ref": "#/$defs/n5_WorkflowPosition"
        },
        "groupId": {
          "type": "string"
        },
        "importedSelection": {
          "$ref": "#/$defs/n6_WorkflowImportedSelection"
        },
        "type": {
          "const": "storyboard_source"
        },
        "data": {
          "$ref": "#/$defs/n46___type"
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
    "n46___type": {
      "type": "object",
      "properties": {
        "bookId": {
          "type": "string"
        },
        "name": {
          "type": "string"
        },
        "rowScope": {
          "$ref": "#/$defs/n47_object"
        }
      },
      "required": [
        "bookId",
        "rowScope"
      ],
      "additionalProperties": false
    },
    "n48___type": {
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
    "n49___type": {
      "type": "object",
      "properties": {
        "kind": {
          "const": "selected"
        },
        "rowIds": {
          "$ref": "#/$defs/n50_ReadonlyArray"
        }
      },
      "required": [
        "kind",
        "rowIds"
      ],
      "additionalProperties": false
    },
    "n50_ReadonlyArray": {
      "type": "array",
      "items": {
        "type": "string"
      }
    },
    "n47_object": {
      "anyOf": [
        {
          "$ref": "#/$defs/n48___type"
        },
        {
          "$ref": "#/$defs/n49___type"
        }
      ]
    },
    "n51_WorkflowCompatibilityNode": {
      "type": "object",
      "properties": {
        "id": {
          "type": "string"
        },
        "position": {
          "$ref": "#/$defs/n5_WorkflowPosition"
        },
        "groupId": {
          "type": "string"
        },
        "importedSelection": {
          "$ref": "#/$defs/n6_WorkflowImportedSelection"
        },
        "type": {
          "const": "compatibility"
        },
        "data": {
          "$ref": "#/$defs/n52___type"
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
    "n52___type": {
      "type": "object",
      "properties": {
        "label": {
          "type": "string"
        },
        "archive": {
          "$ref": "#/$defs/n53___type"
        },
        "reason": {
          "$ref": "#/$defs/n66_object"
        }
      },
      "required": [
        "label",
        "archive",
        "reason"
      ],
      "additionalProperties": false
    },
    "n53___type": {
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
          "$ref": "#/$defs/n54_object"
        },
        "namespace": {
          "type": "string"
        },
        "payload": {
          "$ref": "#/$defs/n55___type"
        },
        "identityMap": {
          "$ref": "#/$defs/n59_Readonly"
        },
        "attachments": {
          "$ref": "#/$defs/n61_ReadonlyArray"
        },
        "files": {
          "$ref": "#/$defs/n64_ReadonlyArray"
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
    "n54_object": {
      "anyOf": [
        {
          "type": "string"
        },
        {
          "type": "number"
        }
      ]
    },
    "n55___type": {
      "type": "object",
      "properties": {},
      "required": [],
      "additionalProperties": {
        "$ref": "#/$defs/n56_WorkflowArchiveJson"
      }
    },
    "n57_Array": {
      "type": "array",
      "items": {
        "$ref": "#/$defs/n56_WorkflowArchiveJson"
      }
    },
    "n58___type": {
      "type": "object",
      "properties": {},
      "required": [],
      "additionalProperties": {
        "$ref": "#/$defs/n56_WorkflowArchiveJson"
      }
    },
    "n56_WorkflowArchiveJson": {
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
          "$ref": "#/$defs/n57_Array"
        },
        {
          "$ref": "#/$defs/n58___type"
        }
      ]
    },
    "n59_Readonly": {
      "type": "object",
      "properties": {},
      "required": [],
      "additionalProperties": {
        "$ref": "#/$defs/n60_Readonly"
      }
    },
    "n60_Readonly": {
      "type": "object",
      "properties": {},
      "required": [],
      "additionalProperties": {
        "type": "string"
      }
    },
    "n62___type": {
      "type": "object",
      "properties": {
        "kind": {
          "$ref": "#/$defs/n63_object"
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
    "n63_object": {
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
    "n61_ReadonlyArray": {
      "type": "array",
      "items": {
        "$ref": "#/$defs/n62___type"
      }
    },
    "n65___type": {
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
    "n64_ReadonlyArray": {
      "type": "array",
      "items": {
        "$ref": "#/$defs/n65___type"
      }
    },
    "n66_object": {
      "anyOf": [
        {
          "const": "unsupported_node"
        },
        {
          "const": "invalid_parameters"
        }
      ]
    },
    "n67_WorkflowImportedResultNode": {
      "type": "object",
      "properties": {
        "id": {
          "type": "string"
        },
        "type": {
          "const": "imported_result"
        },
        "position": {
          "$ref": "#/$defs/n68___type"
        },
        "groupId": {
          "type": "string"
        },
        "data": {
          "$ref": "#/$defs/n69___type"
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
    "n68___type": {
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
    "n69___type": {
      "type": "object",
      "properties": {
        "name": {
          "type": "string"
        },
        "mediaKind": {
          "$ref": "#/$defs/n70_object"
        },
        "reference": {
          "$ref": "#/$defs/n71_Readonly"
        }
      },
      "required": [
        "name",
        "mediaKind",
        "reference"
      ],
      "additionalProperties": false
    },
    "n70_object": {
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
    "n71_Readonly": {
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
    "n72_WorkflowImageAssetNode": {
      "type": "object",
      "properties": {
        "id": {
          "type": "string"
        },
        "position": {
          "$ref": "#/$defs/n5_WorkflowPosition"
        },
        "groupId": {
          "type": "string"
        },
        "importedSelection": {
          "$ref": "#/$defs/n6_WorkflowImportedSelection"
        },
        "type": {
          "const": "image_asset"
        },
        "data": {
          "$ref": "#/$defs/n73_WorkflowAssetNodeData"
        },
        "materialOrigin": {
          "$ref": "#/$defs/n76_Readonly"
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
    "n73_WorkflowAssetNodeData": {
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
          "$ref": "#/$defs/n74_AssetStatus"
        },
        "namespace": {
          "$ref": "#/$defs/n75_object"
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
    "n74_AssetStatus": {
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
    "n75_object": {
      "anyOf": [
        {
          "const": "hoodmagic"
        },
        {
          "const": "public"
        }
      ]
    },
    "n76_Readonly": {
      "type": "object",
      "properties": {
        "node": {
          "$ref": "#/$defs/n77_object"
        },
        "incomingEdges": {
          "$ref": "#/$defs/n237_ReadonlyArray"
        }
      },
      "required": [
        "node",
        "incomingEdges"
      ],
      "additionalProperties": false
    },
    "n78_WorkflowAudioGenerationNode": {
      "type": "object",
      "properties": {
        "id": {
          "type": "string"
        },
        "position": {
          "$ref": "#/$defs/n5_WorkflowPosition"
        },
        "groupId": {
          "type": "string"
        },
        "importedSelection": {
          "$ref": "#/$defs/n6_WorkflowImportedSelection"
        },
        "type": {
          "const": "audio_generation"
        },
        "data": {
          "$ref": "#/$defs/n79_object"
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
    "n79_object": {
      "type": "object",
      "properties": {
        "label": {
          "type": "string"
        },
        "labelMode": {
          "$ref": "#/$defs/n80_WorkflowGenerationNodeLabelMode"
        },
        "transferRecipe": {
          "$ref": "#/$defs/n81_Readonly"
        },
        "prompt": {
          "type": "string"
        },
        "audioModeDrafts": {
          "$ref": "#/$defs/n86_Partial"
        },
        "audioIntent": {
          "$ref": "#/$defs/n96_object"
        },
        "audioContent": {
          "$ref": "#/$defs/n97___type"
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
          "$ref": "#/$defs/n88_Readonly"
        },
        "voice": {
          "type": "string"
        },
        "responseFormat": {
          "$ref": "#/$defs/n91_object"
        },
        "speed": {
          "type": "number"
        },
        "audioReferenceAssets": {
          "$ref": "#/$defs/n92_ReadonlyArray"
        },
        "sourceAsset": {
          "$ref": "#/$defs/n100_WorkflowEmbeddedAsset"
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
    "n80_WorkflowGenerationNodeLabelMode": {
      "anyOf": [
        {
          "const": "default"
        },
        {
          "const": "custom"
        }
      ]
    },
    "n81_Readonly": {
      "type": "object",
      "properties": {
        "version": {
          "const": 1
        },
        "source": {
          "const": "chat_result"
        },
        "missingFields": {
          "$ref": "#/$defs/n50_ReadonlyArray"
        },
        "inputs": {
          "$ref": "#/$defs/n82_ReadonlyArray"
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
    "n83_Readonly": {
      "type": "object",
      "properties": {
        "key": {
          "type": "string"
        },
        "mediaKind": {
          "$ref": "#/$defs/n84_object"
        },
        "role": {
          "type": "string"
        },
        "order": {
          "type": "number"
        },
        "state": {
          "$ref": "#/$defs/n85_object"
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
    "n84_object": {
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
    "n85_object": {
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
    "n82_ReadonlyArray": {
      "type": "array",
      "items": {
        "$ref": "#/$defs/n83_Readonly"
      }
    },
    "n86_Partial": {
      "type": "object",
      "properties": {
        "speech": {
          "$ref": "#/$defs/n87_Readonly"
        },
        "music": {
          "$ref": "#/$defs/n87_Readonly"
        },
        "video_to_sound": {
          "$ref": "#/$defs/n87_Readonly"
        },
        "text_to_sound": {
          "$ref": "#/$defs/n87_Readonly"
        }
      },
      "required": [],
      "additionalProperties": false
    },
    "n87_Readonly": {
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
          "$ref": "#/$defs/n88_Readonly"
        },
        "voice": {
          "type": "string"
        },
        "responseFormat": {
          "$ref": "#/$defs/n91_object"
        },
        "speed": {
          "type": "number"
        },
        "audioReferenceAssets": {
          "$ref": "#/$defs/n92_ReadonlyArray"
        }
      },
      "required": [
        "prompt",
        "providerId",
        "model"
      ],
      "additionalProperties": false
    },
    "n88_Readonly": {
      "type": "object",
      "properties": {
        "schemaId": {
          "type": "string"
        },
        "values": {
          "$ref": "#/$defs/n89_Readonly"
        }
      },
      "required": [
        "schemaId",
        "values"
      ],
      "additionalProperties": false
    },
    "n89_Readonly": {
      "type": "object",
      "properties": {},
      "required": [],
      "additionalProperties": {
        "$ref": "#/$defs/n90_WorkflowAudioParameterPrimitive"
      }
    },
    "n90_WorkflowAudioParameterPrimitive": {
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
    "n91_object": {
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
    "n93_WorkflowRecipeReferenceAsset": {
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
          "$ref": "#/$defs/n74_AssetStatus"
        },
        "namespace": {
          "$ref": "#/$defs/n75_object"
        },
        "mediaType": {
          "$ref": "#/$defs/n94_object"
        },
        "role": {
          "$ref": "#/$defs/n95_VideoContentRole"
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
    "n94_object": {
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
    "n95_VideoContentRole": {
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
    "n92_ReadonlyArray": {
      "type": "array",
      "items": {
        "$ref": "#/$defs/n93_WorkflowRecipeReferenceAsset"
      }
    },
    "n96_object": {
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
    "n97___type": {
      "type": "object",
      "properties": {
        "lyrics": {
          "type": "string"
        },
        "instrumental": {
          "type": "boolean"
        },
        "musicInputMode": {
          "$ref": "#/$defs/n98_object"
        },
        "modePrompts": {
          "$ref": "#/$defs/n99_Partial"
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
    "n98_object": {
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
    "n99_Partial": {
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
    "n100_WorkflowEmbeddedAsset": {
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
          "$ref": "#/$defs/n74_AssetStatus"
        },
        "namespace": {
          "$ref": "#/$defs/n75_object"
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
    "n101_WorkflowVideoGenerationNode": {
      "type": "object",
      "properties": {
        "id": {
          "type": "string"
        },
        "position": {
          "$ref": "#/$defs/n5_WorkflowPosition"
        },
        "groupId": {
          "type": "string"
        },
        "importedSelection": {
          "$ref": "#/$defs/n6_WorkflowImportedSelection"
        },
        "type": {
          "const": "video_generation"
        },
        "data": {
          "$ref": "#/$defs/n102_object"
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
    "n102_object": {
      "type": "object",
      "properties": {
        "label": {
          "type": "string"
        },
        "labelMode": {
          "$ref": "#/$defs/n80_WorkflowGenerationNodeLabelMode"
        },
        "transferRecipe": {
          "$ref": "#/$defs/n81_Readonly"
        },
        "officialRegistrations": {
          "$ref": "#/$defs/n103_ReadonlyArray"
        },
        "minimax": {
          "$ref": "#/$defs/n107_Readonly"
        },
        "kling": {
          "$ref": "#/$defs/n110_Readonly"
        },
        "providerResources": {
          "$ref": "#/$defs/n117_ReadonlyArray"
        },
        "bailian": {
          "$ref": "#/$defs/n119_Readonly"
        },
        "draft": {
          "type": "boolean"
        },
        "avatar": {
          "$ref": "#/$defs/n148_Readonly"
        },
        "lipSync": {
          "$ref": "#/$defs/n149_Readonly"
        },
        "motionControl": {
          "$ref": "#/$defs/n150_Readonly"
        },
        "annotationPrompt": {
          "$ref": "#/$defs/n151_Readonly"
        },
        "annotationDocument": {
          "$ref": "#/$defs/n154_Readonly"
        },
        "attachments": {
          "$ref": "#/$defs/n155_ReadonlyArray"
        },
        "outputFormat": {
          "$ref": "#/$defs/n159_object"
        },
        "primarySource": {
          "$ref": "#/$defs/n160_VideoPrimarySourceIdentity"
        },
        "extendDirection": {
          "$ref": "#/$defs/n164_object"
        },
        "editRange": {
          "$ref": "#/$defs/n165_Readonly"
        },
        "storyboardInput": {
          "$ref": "#/$defs/n166_Readonly"
        },
        "prompt": {
          "type": "string"
        },
        "requiredCapability": {
          "const": "text-to-video"
        },
        "provider": {
          "$ref": "#/$defs/n179_VideoProviderType"
        },
        "model": {
          "type": "string"
        },
        "modelConfigId": {
          "type": "string"
        },
        "resolution": {
          "$ref": "#/$defs/n177_VideoResolution"
        },
        "ratio": {
          "$ref": "#/$defs/n180_VideoRatio"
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
          "$ref": "#/$defs/n178_object"
        },
        "generationMode": {
          "$ref": "#/$defs/n181_VideoGenerationMode"
        },
        "frameInputs": {
          "$ref": "#/$defs/n182_Readonly"
        },
        "primarySourceNodeId": {
          "type": "string"
        },
        "operationReferenceAssets": {
          "$ref": "#/$defs/n92_ReadonlyArray"
        },
        "videoOperationDrafts": {
          "$ref": "#/$defs/n190_Partial"
        },
        "videoOperationSourceDrafts": {
          "$ref": "#/$defs/n192_Record"
        },
        "functionMode": {
          "$ref": "#/$defs/n195_object"
        },
        "sourceAsset": {
          "$ref": "#/$defs/n100_WorkflowEmbeddedAsset"
        },
        "selectedRunId": {
          "type": "string"
        },
        "selection": {
          "$ref": "#/$defs/n196_Readonly"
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
    "n104_Readonly": {
      "type": "object",
      "properties": {
        "kind": {
          "const": "official_registration"
        },
        "registrationId": {
          "type": "string"
        },
        "mediaKind": {
          "$ref": "#/$defs/n105_object"
        },
        "role": {
          "$ref": "#/$defs/n106_object"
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
    "n105_object": {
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
    "n106_object": {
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
    "n103_ReadonlyArray": {
      "type": "array",
      "items": {
        "$ref": "#/$defs/n104_Readonly"
      }
    },
    "n107_Readonly": {
      "type": "object",
      "properties": {
        "promptExpansionMode": {
          "$ref": "#/$defs/n108_object"
        },
        "videoAgent": {
          "$ref": "#/$defs/n109_Readonly"
        }
      },
      "required": [],
      "additionalProperties": false
    },
    "n108_object": {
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
    "n109_Readonly": {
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
    "n110_Readonly": {
      "type": "object",
      "properties": {
        "editSession": {
          "$ref": "#/$defs/n111_Readonly"
        },
        "multiShot": {
          "type": "boolean"
        },
        "audio": {
          "$ref": "#/$defs/n114_object"
        },
        "elements": {
          "$ref": "#/$defs/n115_ReadonlyArray"
        }
      },
      "required": [],
      "additionalProperties": false
    },
    "n111_Readonly": {
      "type": "object",
      "properties": {
        "receiptId": {
          "type": "string"
        },
        "selectionRevision": {
          "type": "number"
        },
        "editMode": {
          "$ref": "#/$defs/n112_object"
        },
        "quality": {
          "$ref": "#/$defs/n113_object"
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
    "n112_object": {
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
    "n113_object": {
      "anyOf": [
        {
          "const": "std"
        },
        {
          "const": "pro"
        }
      ]
    },
    "n114_object": {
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
    "n116_Readonly": {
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
    "n115_ReadonlyArray": {
      "type": "array",
      "items": {
        "$ref": "#/$defs/n116_Readonly"
      }
    },
    "n118_Readonly": {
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
          "$ref": "#/$defs/n105_object"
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
    "n117_ReadonlyArray": {
      "type": "array",
      "items": {
        "$ref": "#/$defs/n118_Readonly"
      }
    },
    "n119_Readonly": {
      "type": "object",
      "properties": {
        "animateAnyone": {
          "$ref": "#/$defs/n120_Readonly"
        },
        "emojiPreset": {
          "type": "string"
        },
        "emo": {
          "$ref": "#/$defs/n122_Readonly"
        },
        "livePortrait": {
          "$ref": "#/$defs/n124_Readonly"
        },
        "promptExtend": {
          "type": "boolean"
        },
        "negativePrompt": {
          "type": "string"
        },
        "shotType": {
          "$ref": "#/$defs/n125_object"
        },
        "audioSetting": {
          "$ref": "#/$defs/n126_object"
        },
        "style": {
          "$ref": "#/$defs/n127_Readonly"
        },
        "reference": {
          "$ref": "#/$defs/n128_Readonly"
        },
        "vace": {
          "$ref": "#/$defs/n132_Readonly"
        },
        "retalk": {
          "$ref": "#/$defs/n147_Readonly"
        }
      },
      "required": [],
      "additionalProperties": false
    },
    "n120_Readonly": {
      "type": "object",
      "properties": {
        "templateReceiptId": {
          "type": "string"
        },
        "useReferenceImageBackground": {
          "type": "boolean"
        },
        "videoRatio": {
          "$ref": "#/$defs/n121_object"
        }
      },
      "required": [
        "templateReceiptId"
      ],
      "additionalProperties": false
    },
    "n121_object": {
      "anyOf": [
        {
          "const": "9:16"
        },
        {
          "const": "3:4"
        }
      ]
    },
    "n122_Readonly": {
      "type": "object",
      "properties": {
        "styleLevel": {
          "$ref": "#/$defs/n123_object"
        }
      },
      "required": [],
      "additionalProperties": false
    },
    "n123_object": {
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
    "n124_Readonly": {
      "type": "object",
      "properties": {
        "template": {
          "$ref": "#/$defs/n123_object"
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
    "n125_object": {
      "anyOf": [
        {
          "const": "single"
        },
        {
          "const": "multi"
        }
      ]
    },
    "n126_object": {
      "anyOf": [
        {
          "const": "auto"
        },
        {
          "const": "origin"
        }
      ]
    },
    "n127_Readonly": {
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
    "n128_Readonly": {
      "type": "object",
      "properties": {
        "firstFrameImageIndex": {
          "type": "number"
        },
        "voices": {
          "$ref": "#/$defs/n129_ReadonlyArray"
        }
      },
      "required": [],
      "additionalProperties": false
    },
    "n130_Readonly": {
      "type": "object",
      "properties": {
        "mediaKind": {
          "$ref": "#/$defs/n131_object"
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
    "n131_object": {
      "anyOf": [
        {
          "const": "video"
        },
        {
          "const": "image"
        }
      ]
    },
    "n129_ReadonlyArray": {
      "type": "array",
      "items": {
        "$ref": "#/$defs/n130_Readonly"
      }
    },
    "n132_Readonly": {
      "type": "object",
      "properties": {
        "function": {
          "$ref": "#/$defs/n133_object"
        },
        "imageRoles": {
          "$ref": "#/$defs/n134_ReadonlyArray"
        },
        "controlCondition": {
          "$ref": "#/$defs/n136_object"
        },
        "strength": {
          "type": "number"
        },
        "mask": {
          "$ref": "#/$defs/n137_Readonly"
        },
        "maskType": {
          "$ref": "#/$defs/n138_object"
        },
        "expandRatio": {
          "type": "number"
        },
        "expandMode": {
          "$ref": "#/$defs/n139_object"
        },
        "outpaint": {
          "$ref": "#/$defs/n140_Readonly"
        },
        "extensionFrames": {
          "$ref": "#/$defs/n141_ReadonlyArray"
        },
        "extensionMedia": {
          "$ref": "#/$defs/n144_ReadonlyArray"
        }
      },
      "required": [
        "function"
      ],
      "additionalProperties": false
    },
    "n133_object": {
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
    "n135_object": {
      "anyOf": [
        {
          "const": "obj"
        },
        {
          "const": "bg"
        }
      ]
    },
    "n134_ReadonlyArray": {
      "type": "array",
      "items": {
        "$ref": "#/$defs/n135_object"
      }
    },
    "n136_object": {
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
    "n137_Readonly": {
      "type": "object",
      "properties": {
        "kind": {
          "$ref": "#/$defs/n131_object"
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
    "n138_object": {
      "anyOf": [
        {
          "const": "tracking"
        },
        {
          "const": "fixed"
        }
      ]
    },
    "n139_object": {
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
    "n140_Readonly": {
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
    "n142_Readonly": {
      "type": "object",
      "properties": {
        "kind": {
          "$ref": "#/$defs/n143_object"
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
    "n143_object": {
      "anyOf": [
        {
          "const": "first_frame"
        },
        {
          "const": "last_frame"
        }
      ]
    },
    "n141_ReadonlyArray": {
      "type": "array",
      "items": {
        "$ref": "#/$defs/n142_Readonly"
      }
    },
    "n145_Readonly": {
      "type": "object",
      "properties": {
        "kind": {
          "$ref": "#/$defs/n146_object"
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
    "n146_object": {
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
    "n144_ReadonlyArray": {
      "type": "array",
      "items": {
        "$ref": "#/$defs/n145_Readonly"
      }
    },
    "n147_Readonly": {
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
    "n148_Readonly": {
      "type": "object",
      "properties": {
        "quality": {
          "$ref": "#/$defs/n113_object"
        }
      },
      "required": [],
      "additionalProperties": false
    },
    "n149_Readonly": {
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
    "n150_Readonly": {
      "type": "object",
      "properties": {
        "orientation": {
          "$ref": "#/$defs/n131_object"
        },
        "keepOriginalSound": {
          "type": "boolean"
        },
        "quality": {
          "$ref": "#/$defs/n113_object"
        }
      },
      "required": [],
      "additionalProperties": false
    },
    "n151_Readonly": {
      "type": "object",
      "properties": {
        "schemaVersion": {
          "const": 1
        },
        "bindings": {
          "$ref": "#/$defs/n152_ReadonlyArray"
        }
      },
      "required": [
        "schemaVersion",
        "bindings"
      ],
      "additionalProperties": false
    },
    "n153_Readonly": {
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
    "n152_ReadonlyArray": {
      "type": "array",
      "items": {
        "$ref": "#/$defs/n153_Readonly"
      }
    },
    "n154_Readonly": {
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
    "n157_Readonly": {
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
    "n158_Readonly": {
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
    "n156_VideoOperationAttachment": {
      "anyOf": [
        {
          "$ref": "#/$defs/n157_Readonly"
        },
        {
          "$ref": "#/$defs/n158_Readonly"
        }
      ]
    },
    "n155_ReadonlyArray": {
      "type": "array",
      "items": {
        "$ref": "#/$defs/n156_VideoOperationAttachment"
      }
    },
    "n159_object": {
      "anyOf": [
        {
          "const": "mp4"
        },
        {
          "const": "mov"
        }
      ]
    },
    "n161_Readonly": {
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
    "n162_Readonly": {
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
    "n163_Readonly": {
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
    "n160_VideoPrimarySourceIdentity": {
      "anyOf": [
        {
          "$ref": "#/$defs/n161_Readonly"
        },
        {
          "$ref": "#/$defs/n162_Readonly"
        },
        {
          "$ref": "#/$defs/n163_Readonly"
        }
      ]
    },
    "n164_object": {
      "anyOf": [
        {
          "const": "forward"
        },
        {
          "const": "backward"
        }
      ]
    },
    "n165_Readonly": {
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
    "n166_Readonly": {
      "type": "object",
      "properties": {
        "overrides": {
          "$ref": "#/$defs/n167_Readonly"
        },
        "bindingPolicyVersion": {
          "const": 1
        },
        "source": {
          "$ref": "#/$defs/n175_Readonly"
        },
        "localDraft": {
          "$ref": "#/$defs/n176_Omit"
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
    "n167_Readonly": {
      "type": "object",
      "properties": {
        "configuration": {
          "$ref": "#/$defs/n168_Readonly"
        },
        "disabledParameters": {
          "$ref": "#/$defs/n170_ReadonlyArray"
        },
        "prompt": {
          "$ref": "#/$defs/n172_Readonly"
        }
      },
      "required": [],
      "additionalProperties": false
    },
    "n168_Readonly": {
      "type": "object",
      "properties": {
        "mode": {
          "$ref": "#/$defs/n169_object"
        },
        "modelConfigId": {
          "$ref": "#/$defs/n169_object"
        },
        "aspectRatio": {
          "$ref": "#/$defs/n169_object"
        },
        "resolution": {
          "$ref": "#/$defs/n169_object"
        },
        "durationSeconds": {
          "$ref": "#/$defs/n169_object"
        },
        "generateAudio": {
          "$ref": "#/$defs/n169_object"
        },
        "seed": {
          "$ref": "#/$defs/n169_object"
        }
      },
      "required": [],
      "additionalProperties": false
    },
    "n169_object": {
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
    "n171_object": {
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
    "n170_ReadonlyArray": {
      "type": "array",
      "items": {
        "$ref": "#/$defs/n171_object"
      }
    },
    "n172_Readonly": {
      "type": "object",
      "properties": {
        "mode": {
          "$ref": "#/$defs/n173_object"
        },
        "text": {
          "type": "string"
        },
        "contextEdit": {
          "$ref": "#/$defs/n174_Readonly"
        }
      },
      "required": [
        "mode",
        "text"
      ],
      "additionalProperties": false
    },
    "n173_object": {
      "anyOf": [
        {
          "const": "replace"
        },
        {
          "const": "append"
        }
      ]
    },
    "n174_Readonly": {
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
    "n175_Readonly": {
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
    "n176_Omit": {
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
          "$ref": "#/$defs/n177_VideoResolution"
        },
        "generateAudio": {
          "type": "boolean"
        },
        "seed": {
          "$ref": "#/$defs/n178_object"
        },
        "label": {
          "type": "string"
        },
        "labelMode": {
          "$ref": "#/$defs/n80_WorkflowGenerationNodeLabelMode"
        },
        "transferRecipe": {
          "$ref": "#/$defs/n81_Readonly"
        },
        "officialRegistrations": {
          "$ref": "#/$defs/n103_ReadonlyArray"
        },
        "minimax": {
          "$ref": "#/$defs/n107_Readonly"
        },
        "kling": {
          "$ref": "#/$defs/n110_Readonly"
        },
        "providerResources": {
          "$ref": "#/$defs/n117_ReadonlyArray"
        },
        "bailian": {
          "$ref": "#/$defs/n119_Readonly"
        },
        "draft": {
          "type": "boolean"
        },
        "avatar": {
          "$ref": "#/$defs/n148_Readonly"
        },
        "lipSync": {
          "$ref": "#/$defs/n149_Readonly"
        },
        "motionControl": {
          "$ref": "#/$defs/n150_Readonly"
        },
        "annotationPrompt": {
          "$ref": "#/$defs/n151_Readonly"
        },
        "annotationDocument": {
          "$ref": "#/$defs/n154_Readonly"
        },
        "attachments": {
          "$ref": "#/$defs/n155_ReadonlyArray"
        },
        "outputFormat": {
          "$ref": "#/$defs/n159_object"
        },
        "primarySource": {
          "$ref": "#/$defs/n160_VideoPrimarySourceIdentity"
        },
        "extendDirection": {
          "$ref": "#/$defs/n164_object"
        },
        "editRange": {
          "$ref": "#/$defs/n165_Readonly"
        },
        "requiredCapability": {
          "const": "text-to-video"
        },
        "provider": {
          "$ref": "#/$defs/n179_VideoProviderType"
        },
        "ratio": {
          "$ref": "#/$defs/n180_VideoRatio"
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
          "$ref": "#/$defs/n181_VideoGenerationMode"
        },
        "frameInputs": {
          "$ref": "#/$defs/n182_Readonly"
        },
        "primarySourceNodeId": {
          "type": "string"
        },
        "operationReferenceAssets": {
          "$ref": "#/$defs/n92_ReadonlyArray"
        },
        "videoOperationDrafts": {
          "$ref": "#/$defs/n190_Partial"
        },
        "videoOperationSourceDrafts": {
          "$ref": "#/$defs/n192_Record"
        },
        "functionMode": {
          "$ref": "#/$defs/n195_object"
        },
        "sourceAsset": {
          "$ref": "#/$defs/n100_WorkflowEmbeddedAsset"
        },
        "selectedRunId": {
          "type": "string"
        },
        "selection": {
          "$ref": "#/$defs/n196_Readonly"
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
    "n177_VideoResolution": {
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
    "n178_object": {
      "type": "number"
    },
    "n179_VideoProviderType": {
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
    "n180_VideoRatio": {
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
    "n181_VideoGenerationMode": {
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
    "n182_Readonly": {
      "type": "object",
      "properties": {
        "version": {
          "const": 1
        },
        "slots": {
          "$ref": "#/$defs/n183_ReadonlyArray"
        }
      },
      "required": [
        "version",
        "slots"
      ],
      "additionalProperties": false
    },
    "n184_Readonly": {
      "type": "object",
      "properties": {
        "role": {
          "$ref": "#/$defs/n185_WorkflowFrameRole"
        },
        "edgeId": {
          "type": "string"
        },
        "sourceNodeId": {
          "type": "string"
        },
        "source": {
          "$ref": "#/$defs/n186_WorkflowFrameSource"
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
    "n185_WorkflowFrameRole": {
      "anyOf": [
        {
          "const": "first_frame"
        },
        {
          "const": "last_frame"
        }
      ]
    },
    "n187_Readonly": {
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
    "n188_Readonly": {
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
    "n189_Readonly": {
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
    "n186_WorkflowFrameSource": {
      "anyOf": [
        {
          "$ref": "#/$defs/n187_Readonly"
        },
        {
          "$ref": "#/$defs/n188_Readonly"
        },
        {
          "$ref": "#/$defs/n189_Readonly"
        }
      ]
    },
    "n183_ReadonlyArray": {
      "type": "array",
      "items": {
        "$ref": "#/$defs/n184_Readonly"
      }
    },
    "n190_Partial": {
      "type": "object",
      "properties": {
        "normal": {
          "$ref": "#/$defs/n191_Omit"
        },
        "edit": {
          "$ref": "#/$defs/n191_Omit"
        },
        "extend": {
          "$ref": "#/$defs/n191_Omit"
        }
      },
      "required": [],
      "additionalProperties": false
    },
    "n191_Omit": {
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
          "$ref": "#/$defs/n177_VideoResolution"
        },
        "generateAudio": {
          "type": "boolean"
        },
        "seed": {
          "$ref": "#/$defs/n178_object"
        },
        "storyboardInput": {
          "$ref": "#/$defs/n166_Readonly"
        },
        "label": {
          "type": "string"
        },
        "labelMode": {
          "$ref": "#/$defs/n80_WorkflowGenerationNodeLabelMode"
        },
        "transferRecipe": {
          "$ref": "#/$defs/n81_Readonly"
        },
        "officialRegistrations": {
          "$ref": "#/$defs/n103_ReadonlyArray"
        },
        "minimax": {
          "$ref": "#/$defs/n107_Readonly"
        },
        "kling": {
          "$ref": "#/$defs/n110_Readonly"
        },
        "providerResources": {
          "$ref": "#/$defs/n117_ReadonlyArray"
        },
        "bailian": {
          "$ref": "#/$defs/n119_Readonly"
        },
        "draft": {
          "type": "boolean"
        },
        "avatar": {
          "$ref": "#/$defs/n148_Readonly"
        },
        "lipSync": {
          "$ref": "#/$defs/n149_Readonly"
        },
        "motionControl": {
          "$ref": "#/$defs/n150_Readonly"
        },
        "annotationPrompt": {
          "$ref": "#/$defs/n151_Readonly"
        },
        "annotationDocument": {
          "$ref": "#/$defs/n154_Readonly"
        },
        "attachments": {
          "$ref": "#/$defs/n155_ReadonlyArray"
        },
        "outputFormat": {
          "$ref": "#/$defs/n159_object"
        },
        "primarySource": {
          "$ref": "#/$defs/n160_VideoPrimarySourceIdentity"
        },
        "extendDirection": {
          "$ref": "#/$defs/n164_object"
        },
        "editRange": {
          "$ref": "#/$defs/n165_Readonly"
        },
        "requiredCapability": {
          "const": "text-to-video"
        },
        "provider": {
          "$ref": "#/$defs/n179_VideoProviderType"
        },
        "ratio": {
          "$ref": "#/$defs/n180_VideoRatio"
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
          "$ref": "#/$defs/n181_VideoGenerationMode"
        },
        "frameInputs": {
          "$ref": "#/$defs/n182_Readonly"
        },
        "primarySourceNodeId": {
          "type": "string"
        },
        "operationReferenceAssets": {
          "$ref": "#/$defs/n92_ReadonlyArray"
        },
        "videoOperationSourceDrafts": {
          "$ref": "#/$defs/n192_Record"
        },
        "functionMode": {
          "$ref": "#/$defs/n195_object"
        },
        "sourceAsset": {
          "$ref": "#/$defs/n100_WorkflowEmbeddedAsset"
        },
        "selectedRunId": {
          "type": "string"
        },
        "selection": {
          "$ref": "#/$defs/n196_Readonly"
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
    "n192_Record": {
      "type": "object",
      "properties": {},
      "required": [],
      "additionalProperties": {
        "$ref": "#/$defs/n193_WorkflowVideoOperationSourcePromptDraft"
      }
    },
    "n193_WorkflowVideoOperationSourcePromptDraft": {
      "type": "object",
      "properties": {
        "annotationPrompt": {
          "$ref": "#/$defs/n151_Readonly"
        },
        "annotationDocument": {
          "$ref": "#/$defs/n154_Readonly"
        },
        "primarySource": {
          "$ref": "#/$defs/n160_VideoPrimarySourceIdentity"
        },
        "editRange": {
          "$ref": "#/$defs/n165_Readonly"
        },
        "generationMode": {
          "$ref": "#/$defs/n194_object"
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
    "n194_object": {
      "anyOf": [
        {
          "const": "edit"
        },
        {
          "const": "extend"
        }
      ]
    },
    "n195_object": {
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
    "n196_Readonly": {
      "type": "object",
      "properties": {
        "policy": {
          "$ref": "#/$defs/n197_object"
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
          "$ref": "#/$defs/n198_object"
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
    "n197_object": {
      "anyOf": [
        {
          "const": "pinned"
        },
        {
          "const": "auto_latest_success"
        }
      ]
    },
    "n198_object": {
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
    "n199_WorkflowImageGenerationNode": {
      "type": "object",
      "properties": {
        "id": {
          "type": "string"
        },
        "position": {
          "$ref": "#/$defs/n5_WorkflowPosition"
        },
        "groupId": {
          "type": "string"
        },
        "importedSelection": {
          "$ref": "#/$defs/n6_WorkflowImportedSelection"
        },
        "type": {
          "const": "image_generation"
        },
        "data": {
          "$ref": "#/$defs/n200_object"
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
    "n201_object": {
      "type": "object",
      "properties": {
        "label": {
          "type": "string"
        },
        "labelMode": {
          "$ref": "#/$defs/n80_WorkflowGenerationNodeLabelMode"
        },
        "transferRecipe": {
          "$ref": "#/$defs/n81_Readonly"
        },
        "advancedOptions": {
          "$ref": "#/$defs/n202_Readonly"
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
          "$ref": "#/$defs/n222_object"
        },
        "resolutionTier": {
          "$ref": "#/$defs/n223_object"
        },
        "size": {
          "type": "string"
        },
        "quality": {
          "$ref": "#/$defs/n224_object"
        },
        "outputFormat": {
          "$ref": "#/$defs/n225_object"
        },
        "count": {
          "type": "number"
        },
        "functionMode": {
          "$ref": "#/$defs/n226_object"
        },
        "invocationInputs": {
          "$ref": "#/$defs/n227_ReadonlyArray"
        },
        "imageReferenceAssets": {
          "$ref": "#/$defs/n92_ReadonlyArray"
        },
        "imageEditorSource": {
          "$ref": "#/$defs/n235_Readonly"
        },
        "editSizeOverride": {
          "type": "string"
        },
        "sourceAsset": {
          "$ref": "#/$defs/n100_WorkflowEmbeddedAsset"
        },
        "selection": {
          "$ref": "#/$defs/n196_Readonly"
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
    "n202_Readonly": {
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
          "$ref": "#/$defs/n203_ReadonlyArray"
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
          "$ref": "#/$defs/n205_object"
        },
        "boundingBoxes": {
          "$ref": "#/$defs/n206_ReadonlyArray"
        },
        "colorPalette": {
          "$ref": "#/$defs/n209_ReadonlyArray"
        },
        "artStyle": {
          "$ref": "#/$defs/n211_object"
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
          "$ref": "#/$defs/n212_object"
        },
        "inputFidelity": {
          "$ref": "#/$defs/n213_object"
        },
        "moderation": {
          "$ref": "#/$defs/n214_object"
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
          "$ref": "#/$defs/n215_object"
        },
        "styleWeight": {
          "type": "number"
        },
        "promptOptimizeMode": {
          "$ref": "#/$defs/n216_object"
        },
        "negativePrompt": {
          "type": "string"
        },
        "promptExtend": {
          "type": "boolean"
        },
        "promptExtendMode": {
          "$ref": "#/$defs/n217_object"
        },
        "thinking": {
          "type": "boolean"
        },
        "thinkingLevel": {
          "$ref": "#/$defs/n218_object"
        },
        "sequential": {
          "type": "boolean"
        },
        "imageOperation": {
          "$ref": "#/$defs/n219_object"
        },
        "sceneReferenceIndex": {
          "type": "number"
        },
        "styleReferenceIndex": {
          "type": "number"
        },
        "imageReference": {
          "$ref": "#/$defs/n220_object"
        },
        "imageFidelity": {
          "type": "number"
        },
        "humanFidelity": {
          "type": "number"
        },
        "resultType": {
          "$ref": "#/$defs/n221_object"
        }
      },
      "required": [],
      "additionalProperties": false
    },
    "n204_Readonly": {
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
    "n203_ReadonlyArray": {
      "type": "array",
      "items": {
        "$ref": "#/$defs/n204_Readonly"
      }
    },
    "n205_object": {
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
    "n208_object": {
      "type": "array",
      "items": {
        "type": "number"
      }
    },
    "n207_ReadonlyArray": {
      "type": "array",
      "items": {
        "$ref": "#/$defs/n208_object"
      }
    },
    "n206_ReadonlyArray": {
      "type": "array",
      "items": {
        "$ref": "#/$defs/n207_ReadonlyArray"
      }
    },
    "n210_Readonly": {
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
    "n209_ReadonlyArray": {
      "type": "array",
      "items": {
        "$ref": "#/$defs/n210_Readonly"
      }
    },
    "n211_object": {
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
    "n212_object": {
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
    "n213_object": {
      "anyOf": [
        {
          "const": "high"
        },
        {
          "const": "low"
        }
      ]
    },
    "n214_object": {
      "anyOf": [
        {
          "const": "auto"
        },
        {
          "const": "low"
        }
      ]
    },
    "n215_object": {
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
    "n216_object": {
      "anyOf": [
        {
          "const": "standard"
        },
        {
          "const": "fast"
        }
      ]
    },
    "n217_object": {
      "anyOf": [
        {
          "const": "direct"
        },
        {
          "const": "agent"
        }
      ]
    },
    "n218_object": {
      "anyOf": [
        {
          "const": "high"
        },
        {
          "const": "minimal"
        }
      ]
    },
    "n219_object": {
      "anyOf": [
        {
          "const": "standard"
        },
        {
          "const": "multi_reference"
        }
      ]
    },
    "n220_object": {
      "anyOf": [
        {
          "const": "subject"
        },
        {
          "const": "face"
        }
      ]
    },
    "n221_object": {
      "anyOf": [
        {
          "const": "single"
        },
        {
          "const": "series"
        }
      ]
    },
    "n222_object": {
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
    "n223_object": {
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
    "n224_object": {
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
    "n225_object": {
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
    "n226_object": {
      "anyOf": [
        {
          "const": "generate"
        },
        {
          "const": "image_editor"
        }
      ]
    },
    "n229_object": {
      "type": "object",
      "properties": {
        "role": {
          "$ref": "#/$defs/n230_object"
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
    "n230_object": {
      "anyOf": [
        {
          "const": "image"
        },
        {
          "const": "mask"
        }
      ]
    },
    "n231_object": {
      "type": "object",
      "properties": {
        "role": {
          "$ref": "#/$defs/n230_object"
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
    "n232_object": {
      "type": "object",
      "properties": {
        "role": {
          "$ref": "#/$defs/n230_object"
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
    "n233_object": {
      "type": "object",
      "properties": {
        "role": {
          "$ref": "#/$defs/n230_object"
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
          "$ref": "#/$defs/n234_object"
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
    "n234_object": {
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
    "n228_WorkflowImageInvocationInput": {
      "anyOf": [
        {
          "$ref": "#/$defs/n229_object"
        },
        {
          "$ref": "#/$defs/n231_object"
        },
        {
          "$ref": "#/$defs/n232_object"
        },
        {
          "$ref": "#/$defs/n233_object"
        }
      ]
    },
    "n227_ReadonlyArray": {
      "type": "array",
      "items": {
        "$ref": "#/$defs/n228_WorkflowImageInvocationInput"
      }
    },
    "n235_Readonly": {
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
    "n236_object": {
      "type": "object",
      "properties": {
        "label": {
          "type": "string"
        },
        "labelMode": {
          "$ref": "#/$defs/n80_WorkflowGenerationNodeLabelMode"
        },
        "transferRecipe": {
          "$ref": "#/$defs/n81_Readonly"
        },
        "advancedOptions": {
          "$ref": "#/$defs/n202_Readonly"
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
          "$ref": "#/$defs/n222_object"
        },
        "resolutionTier": {
          "$ref": "#/$defs/n223_object"
        },
        "size": {
          "type": "string"
        },
        "quality": {
          "$ref": "#/$defs/n224_object"
        },
        "outputFormat": {
          "$ref": "#/$defs/n225_object"
        },
        "count": {
          "type": "number"
        },
        "functionMode": {
          "$ref": "#/$defs/n226_object"
        },
        "invocationInputs": {
          "$ref": "#/$defs/n227_ReadonlyArray"
        },
        "imageReferenceAssets": {
          "$ref": "#/$defs/n92_ReadonlyArray"
        },
        "imageEditorSource": {
          "$ref": "#/$defs/n235_Readonly"
        },
        "editSizeOverride": {
          "type": "string"
        },
        "sourceAsset": {
          "$ref": "#/$defs/n100_WorkflowEmbeddedAsset"
        },
        "selection": {
          "$ref": "#/$defs/n196_Readonly"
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
    "n200_object": {
      "anyOf": [
        {
          "$ref": "#/$defs/n201_object"
        },
        {
          "$ref": "#/$defs/n236_object"
        }
      ]
    },
    "n77_object": {
      "anyOf": [
        {
          "$ref": "#/$defs/n78_WorkflowAudioGenerationNode"
        },
        {
          "$ref": "#/$defs/n101_WorkflowVideoGenerationNode"
        },
        {
          "$ref": "#/$defs/n199_WorkflowImageGenerationNode"
        }
      ]
    },
    "n238_WorkflowEdge": {
      "type": "object",
      "properties": {
        "id": {
          "type": "string"
        },
        "sourceNodeId": {
          "type": "string"
        },
        "sourceHandle": {
          "$ref": "#/$defs/n239_WorkflowSourceHandle"
        },
        "targetNodeId": {
          "type": "string"
        },
        "targetHandle": {
          "$ref": "#/$defs/n240_WorkflowTargetHandle"
        },
        "order": {
          "type": "number"
        },
        "inputRole": {
          "$ref": "#/$defs/n143_object"
        },
        "binding": {
          "$ref": "#/$defs/n241_object"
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
    "n239_WorkflowSourceHandle": {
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
    "n240_WorkflowTargetHandle": {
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
    "n242___type": {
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
    "n243___type": {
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
    "n244___type": {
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
    "n245___type": {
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
    "n246___type": {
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
    "n241_object": {
      "anyOf": [
        {
          "$ref": "#/$defs/n242___type"
        },
        {
          "$ref": "#/$defs/n243___type"
        },
        {
          "$ref": "#/$defs/n244___type"
        },
        {
          "$ref": "#/$defs/n245___type"
        },
        {
          "$ref": "#/$defs/n246___type"
        }
      ]
    },
    "n237_ReadonlyArray": {
      "type": "array",
      "items": {
        "$ref": "#/$defs/n238_WorkflowEdge"
      }
    },
    "n247_WorkflowVideoAssetNode": {
      "type": "object",
      "properties": {
        "id": {
          "type": "string"
        },
        "position": {
          "$ref": "#/$defs/n5_WorkflowPosition"
        },
        "groupId": {
          "type": "string"
        },
        "importedSelection": {
          "$ref": "#/$defs/n6_WorkflowImportedSelection"
        },
        "type": {
          "const": "video_asset"
        },
        "data": {
          "$ref": "#/$defs/n73_WorkflowAssetNodeData"
        },
        "materialOrigin": {
          "$ref": "#/$defs/n76_Readonly"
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
    "n248_WorkflowAudioAssetNode": {
      "type": "object",
      "properties": {
        "id": {
          "type": "string"
        },
        "position": {
          "$ref": "#/$defs/n5_WorkflowPosition"
        },
        "groupId": {
          "type": "string"
        },
        "importedSelection": {
          "$ref": "#/$defs/n6_WorkflowImportedSelection"
        },
        "type": {
          "const": "audio_asset"
        },
        "data": {
          "$ref": "#/$defs/n73_WorkflowAssetNodeData"
        },
        "materialOrigin": {
          "$ref": "#/$defs/n76_Readonly"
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
    "n249_WorkflowPromptNode": {
      "type": "object",
      "properties": {
        "id": {
          "type": "string"
        },
        "position": {
          "$ref": "#/$defs/n5_WorkflowPosition"
        },
        "groupId": {
          "type": "string"
        },
        "importedSelection": {
          "$ref": "#/$defs/n6_WorkflowImportedSelection"
        },
        "type": {
          "const": "prompt"
        },
        "data": {
          "$ref": "#/$defs/n250___type"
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
    "n250___type": {
      "type": "object",
      "properties": {
        "plugin": {
          "$ref": "#/$defs/n251_WorkflowPluginData"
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
    "n251_WorkflowPluginData": {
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
          "$ref": "#/$defs/n252_Record"
        },
        "assets": {
          "$ref": "#/$defs/n253_Array"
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
    "n252_Record": {
      "type": "object",
      "properties": {},
      "required": [],
      "additionalProperties": {
        "type": "string"
      }
    },
    "n254___type": {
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
    "n253_Array": {
      "type": "array",
      "items": {
        "$ref": "#/$defs/n254___type"
      }
    },
    "n255_WorkflowTextGenerationNode": {
      "type": "object",
      "properties": {
        "id": {
          "type": "string"
        },
        "position": {
          "$ref": "#/$defs/n256___type"
        },
        "groupId": {
          "type": "string"
        },
        "importedSelection": {
          "$ref": "#/$defs/n6_WorkflowImportedSelection"
        },
        "type": {
          "const": "text_generation"
        },
        "data": {
          "$ref": "#/$defs/n257_object"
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
    "n256___type": {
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
    "n257_object": {
      "type": "object",
      "properties": {
        "label": {
          "type": "string"
        },
        "labelMode": {
          "$ref": "#/$defs/n80_WorkflowGenerationNodeLabelMode"
        },
        "prompt": {
          "type": "string"
        },
        "documentText": {
          "type": "string"
        },
        "documentGuard": {
          "$ref": "#/$defs/n258_Readonly"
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
          "$ref": "#/$defs/n260_ReadonlyArray"
        },
        "videoContextProcessing": {
          "$ref": "#/$defs/n269_Readonly"
        },
        "audioContextProcessing": {
          "$ref": "#/$defs/n272_Readonly"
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
    "n258_Readonly": {
      "type": "object",
      "properties": {
        "instanceId": {
          "type": "string"
        },
        "bodyRevision": {
          "type": "number"
        },
        "appliedGeneration": {
          "$ref": "#/$defs/n259_Readonly"
        }
      },
      "required": [
        "instanceId",
        "bodyRevision"
      ],
      "additionalProperties": false
    },
    "n259_Readonly": {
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
    "n262_Readonly": {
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
          "$ref": "#/$defs/n234_object"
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
    "n263_Readonly": {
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
    "n264_Readonly": {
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
          "$ref": "#/$defs/n265_object"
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
          "$ref": "#/$defs/n266_object"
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
    "n265_object": {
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
    "n266_object": {
      "anyOf": [
        {
          "const": "text-extraction"
        },
        {
          "const": "pdf-pages"
        }
      ]
    },
    "n267_Readonly": {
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
          "$ref": "#/$defs/n268_object"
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
          "$ref": "#/$defs/n269_Readonly"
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
    "n268_object": {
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
    "n269_Readonly": {
      "type": "object",
      "properties": {
        "mode": {
          "$ref": "#/$defs/n270_object"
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
    "n270_object": {
      "anyOf": [
        {
          "const": "native"
        },
        {
          "const": "frame-analysis"
        }
      ]
    },
    "n271_Readonly": {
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
          "$ref": "#/$defs/n272_Readonly"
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
    "n272_Readonly": {
      "type": "object",
      "properties": {
        "mode": {
          "$ref": "#/$defs/n273_object"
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
    "n273_object": {
      "anyOf": [
        {
          "const": "native"
        },
        {
          "const": "transcription-required"
        }
      ]
    },
    "n261_WorkflowTextGenerationAttachment": {
      "anyOf": [
        {
          "$ref": "#/$defs/n262_Readonly"
        },
        {
          "$ref": "#/$defs/n263_Readonly"
        },
        {
          "$ref": "#/$defs/n264_Readonly"
        },
        {
          "$ref": "#/$defs/n267_Readonly"
        },
        {
          "$ref": "#/$defs/n271_Readonly"
        }
      ]
    },
    "n260_ReadonlyArray": {
      "type": "array",
      "items": {
        "$ref": "#/$defs/n261_WorkflowTextGenerationAttachment"
      }
    },
    "n274_WorkflowAudioResultNode": {
      "type": "object",
      "properties": {
        "id": {
          "type": "string"
        },
        "position": {
          "$ref": "#/$defs/n5_WorkflowPosition"
        },
        "groupId": {
          "type": "string"
        },
        "importedSelection": {
          "$ref": "#/$defs/n6_WorkflowImportedSelection"
        },
        "type": {
          "const": "audio_result"
        },
        "data": {
          "$ref": "#/$defs/n275___type"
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
    "n275___type": {
      "type": "object",
      "properties": {
        "name": {
          "type": "string"
        },
        "binding": {
          "$ref": "#/$defs/n276_Readonly"
        }
      },
      "required": [
        "name",
        "binding"
      ],
      "additionalProperties": false
    },
    "n276_Readonly": {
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
    "n277_WorkflowVideoResultNode": {
      "type": "object",
      "properties": {
        "id": {
          "type": "string"
        },
        "position": {
          "$ref": "#/$defs/n5_WorkflowPosition"
        },
        "groupId": {
          "type": "string"
        },
        "importedSelection": {
          "$ref": "#/$defs/n6_WorkflowImportedSelection"
        },
        "type": {
          "const": "video_result"
        },
        "data": {
          "$ref": "#/$defs/n278___type"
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
    "n278___type": {
      "type": "object",
      "properties": {
        "name": {
          "type": "string"
        },
        "source": {
          "$ref": "#/$defs/n279_VideoArtifactSource"
        },
        "snapshot": {
          "$ref": "#/$defs/n282_WorkflowRunOutput"
        }
      },
      "required": [
        "name",
        "source",
        "snapshot"
      ],
      "additionalProperties": false
    },
    "n280___type": {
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
    "n281___type": {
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
    "n279_VideoArtifactSource": {
      "anyOf": [
        {
          "$ref": "#/$defs/n280___type"
        },
        {
          "$ref": "#/$defs/n281___type"
        }
      ]
    },
    "n282_WorkflowRunOutput": {
      "type": "object",
      "properties": {
        "availability": {
          "$ref": "#/$defs/n283_object"
        },
        "videoUrl": {
          "type": "string"
        },
        "lastFrameUrl": {
          "type": "string"
        },
        "usage": {
          "$ref": "#/$defs/n284_VideoTaskUsage"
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
    "n283_object": {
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
    "n284_VideoTaskUsage": {
      "type": "object",
      "properties": {
        "totalTokens": {
          "type": "number"
        },
        "completionTokens": {
          "type": "number"
        },
        "toolUsage": {
          "$ref": "#/$defs/n285___type"
        }
      },
      "required": [],
      "additionalProperties": false
    },
    "n285___type": {
      "type": "object",
      "properties": {
        "webSearch": {
          "type": "number"
        }
      },
      "required": [],
      "additionalProperties": false
    },
    "n286_WorkflowImageResultNode": {
      "type": "object",
      "properties": {
        "id": {
          "type": "string"
        },
        "position": {
          "$ref": "#/$defs/n5_WorkflowPosition"
        },
        "groupId": {
          "type": "string"
        },
        "importedSelection": {
          "$ref": "#/$defs/n6_WorkflowImportedSelection"
        },
        "type": {
          "const": "image_result"
        },
        "data": {
          "$ref": "#/$defs/n287_object"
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
    "n288___type": {
      "type": "object",
      "properties": {
        "name": {
          "type": "string"
        },
        "binding": {
          "$ref": "#/$defs/n289_Readonly"
        }
      },
      "required": [
        "name",
        "binding"
      ],
      "additionalProperties": false
    },
    "n289_Readonly": {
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
    "n290___type": {
      "type": "object",
      "properties": {
        "name": {
          "type": "string"
        },
        "source": {
          "$ref": "#/$defs/n291_WorkflowImageArtifactSource"
        },
        "snapshot": {
          "$ref": "#/$defs/n294_Readonly"
        }
      },
      "required": [
        "name",
        "source",
        "snapshot"
      ],
      "additionalProperties": false
    },
    "n292_Readonly": {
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
    "n293_Readonly": {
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
    "n291_WorkflowImageArtifactSource": {
      "anyOf": [
        {
          "$ref": "#/$defs/n292_Readonly"
        },
        {
          "$ref": "#/$defs/n293_Readonly"
        }
      ]
    },
    "n294_Readonly": {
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
          "$ref": "#/$defs/n234_object"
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
          "$ref": "#/$defs/n295_object"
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
          "$ref": "#/$defs/n296_ReadonlyArray"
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
    "n295_object": {
      "anyOf": [
        {
          "const": "provider_url"
        },
        {
          "const": "provider_base64"
        }
      ]
    },
    "n297_Readonly": {
      "type": "object",
      "properties": {
        "targetKind": {
          "$ref": "#/$defs/n298_object"
        },
        "status": {
          "$ref": "#/$defs/n299_object"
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
    "n298_object": {
      "anyOf": [
        {
          "const": "public_url"
        },
        {
          "const": "seedance_asset"
        }
      ]
    },
    "n299_object": {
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
    "n296_ReadonlyArray": {
      "type": "array",
      "items": {
        "$ref": "#/$defs/n297_Readonly"
      }
    },
    "n287_object": {
      "anyOf": [
        {
          "$ref": "#/$defs/n288___type"
        },
        {
          "$ref": "#/$defs/n290___type"
        }
      ]
    },
    "n3_WorkflowNode": {
      "anyOf": [
        {
          "$ref": "#/$defs/n4_WorkflowDirectorSceneNode"
        },
        {
          "$ref": "#/$defs/n9_WorkflowDirectorStageNode"
        },
        {
          "$ref": "#/$defs/n10_WorkflowAnimationSourceNode"
        },
        {
          "$ref": "#/$defs/n11_WorkflowPhotoEditorSourceNode"
        },
        {
          "$ref": "#/$defs/n12_WorkflowLocalMediaRecipeNode"
        },
        {
          "$ref": "#/$defs/n25_WorkflowEditSequenceNode"
        },
        {
          "$ref": "#/$defs/n45_WorkflowStoryboardSourceNode"
        },
        {
          "$ref": "#/$defs/n51_WorkflowCompatibilityNode"
        },
        {
          "$ref": "#/$defs/n67_WorkflowImportedResultNode"
        },
        {
          "$ref": "#/$defs/n72_WorkflowImageAssetNode"
        },
        {
          "$ref": "#/$defs/n247_WorkflowVideoAssetNode"
        },
        {
          "$ref": "#/$defs/n248_WorkflowAudioAssetNode"
        },
        {
          "$ref": "#/$defs/n249_WorkflowPromptNode"
        },
        {
          "$ref": "#/$defs/n255_WorkflowTextGenerationNode"
        },
        {
          "$ref": "#/$defs/n78_WorkflowAudioGenerationNode"
        },
        {
          "$ref": "#/$defs/n274_WorkflowAudioResultNode"
        },
        {
          "$ref": "#/$defs/n101_WorkflowVideoGenerationNode"
        },
        {
          "$ref": "#/$defs/n277_WorkflowVideoResultNode"
        },
        {
          "$ref": "#/$defs/n199_WorkflowImageGenerationNode"
        },
        {
          "$ref": "#/$defs/n286_WorkflowImageResultNode"
        }
      ]
    },
    "n2_Array": {
      "type": "array",
      "items": {
        "$ref": "#/$defs/n3_WorkflowNode"
      }
    },
    "n300_Array": {
      "type": "array",
      "items": {
        "$ref": "#/$defs/n238_WorkflowEdge"
      }
    },
    "n302_Readonly": {
      "type": "object",
      "properties": {
        "id": {
          "type": "string"
        },
        "name": {
          "type": "string"
        },
        "color": {
          "$ref": "#/$defs/n303_WorkflowGroupColor"
        }
      },
      "required": [
        "id",
        "name"
      ],
      "additionalProperties": false
    },
    "n303_WorkflowGroupColor": {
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
    "n301_Array": {
      "type": "array",
      "items": {
        "$ref": "#/$defs/n302_Readonly"
      }
    },
    "n304_CanvasResult": {
      "type": "object",
      "properties": {
        "commandId": {
          "type": "string"
        },
        "graphRevision": {
          "type": "number"
        },
        "changedNodeIds": {
          "$ref": "#/$defs/n50_ReadonlyArray"
        },
        "changedEdgeIds": {
          "$ref": "#/$defs/n50_ReadonlyArray"
        },
        "nodeIdentityAssignments": {
          "$ref": "#/$defs/n305_ReadonlyArray"
        },
        "duplicate": {
          "type": "boolean"
        },
        "workflow": {
          "$ref": "#/$defs/n0_WorkflowOutput"
        }
      },
      "required": [
        "commandId",
        "graphRevision",
        "changedNodeIds",
        "changedEdgeIds",
        "nodeIdentityAssignments",
        "duplicate",
        "workflow"
      ],
      "additionalProperties": false
    },
    "n306_Readonly": {
      "type": "object",
      "properties": {
        "draftNodeId": {
          "type": "string"
        },
        "permanentNodeId": {
          "type": "string"
        }
      },
      "required": [
        "draftNodeId",
        "permanentNodeId"
      ],
      "additionalProperties": false
    },
    "n305_ReadonlyArray": {
      "type": "array",
      "items": {
        "$ref": "#/$defs/n306_Readonly"
      }
    },
    "n307_NativeCanvasRenderReceipt": {
      "type": "object",
      "properties": {
        "nodeId": {
          "type": "string"
        },
        "durationMs": {
          "type": "number"
        },
        "operationId": {
          "type": "string"
        },
        "workflowId": {
          "type": "string"
        },
        "state": {
          "$ref": "#/$defs/n308_object"
        },
        "errorCode": {
          "type": "string"
        },
        "sequenceRevision": {
          "type": "number"
        },
        "current": {
          "type": "boolean"
        },
        "artifacts": {
          "$ref": "#/$defs/n309_ReadonlyArray"
        }
      },
      "required": [
        "nodeId",
        "operationId",
        "workflowId",
        "state",
        "sequenceRevision",
        "current"
      ],
      "additionalProperties": false
    },
    "n308_object": {
      "anyOf": [
        {
          "const": "failed"
        },
        {
          "const": "running"
        },
        {
          "const": "succeeded"
        },
        {
          "const": "cancelled"
        },
        {
          "const": "unknown"
        }
      ]
    },
    "n310___type": {
      "type": "object",
      "properties": {
        "role": {
          "const": "video"
        },
        "contentId": {
          "type": "string"
        },
        "previewUrl": {
          "type": "string"
        }
      },
      "required": [
        "role",
        "contentId",
        "previewUrl"
      ],
      "additionalProperties": false
    },
    "n309_ReadonlyArray": {
      "type": "array",
      "items": {
        "$ref": "#/$defs/n310___type"
      }
    },
    "n311_object": {
      "anyOf": [
        {
          "type": "null"
        },
        {
          "$ref": "#/$defs/n307_NativeCanvasRenderReceipt"
        }
      ]
    },
    "n312_Readonly": {
      "type": "object",
      "properties": {
        "workflowId": {
          "type": "string"
        },
        "operationId": {
          "type": "string"
        },
        "nodeId": {
          "type": "string"
        },
        "state": {
          "$ref": "#/$defs/n308_object"
        },
        "sequenceRevision": {
          "type": "number"
        },
        "current": {
          "type": "boolean"
        },
        "name": {
          "type": "string"
        },
        "workflowRun": {
          "const": true
        },
        "lineage": {
          "$ref": "#/$defs/n313___type"
        },
        "audioStatus": {
          "$ref": "#/$defs/n318_object"
        },
        "timestampMs": {
          "type": "number"
        },
        "durationMs": {
          "type": "number"
        },
        "artifacts": {
          "$ref": "#/$defs/n319_ReadonlyArray"
        },
        "errorCode": {
          "type": "string"
        }
      },
      "required": [
        "workflowId",
        "operationId",
        "nodeId",
        "state"
      ],
      "additionalProperties": false
    },
    "n313___type": {
      "type": "object",
      "properties": {
        "graphRevision": {
          "type": "number"
        },
        "sequenceRevision": {
          "type": "number"
        },
        "upstreamOperationId": {
          "type": "string"
        },
        "inputs": {
          "$ref": "#/$defs/n314_ReadonlyArray"
        }
      },
      "required": [
        "graphRevision",
        "sequenceRevision",
        "upstreamOperationId",
        "inputs"
      ],
      "additionalProperties": false
    },
    "n315___type": {
      "type": "object",
      "properties": {
        "edgeId": {
          "type": "string"
        },
        "sourceNodeId": {
          "type": "string"
        },
        "sourcePort": {
          "$ref": "#/$defs/n316_object"
        },
        "targetTrack": {
          "$ref": "#/$defs/n317_object"
        },
        "contentId": {
          "type": "string"
        },
        "contentHash": {
          "type": "string"
        },
        "durationMs": {
          "type": "number"
        }
      },
      "required": [
        "edgeId",
        "sourceNodeId",
        "sourcePort",
        "targetTrack",
        "contentId",
        "contentHash",
        "durationMs"
      ],
      "additionalProperties": false
    },
    "n316_object": {
      "anyOf": [
        {
          "const": "silentVideo"
        },
        {
          "const": "separatedAudio"
        }
      ]
    },
    "n317_object": {
      "anyOf": [
        {
          "const": "sequencePicture"
        },
        {
          "const": "sequenceAudio"
        }
      ]
    },
    "n314_ReadonlyArray": {
      "type": "array",
      "items": {
        "$ref": "#/$defs/n315___type"
      }
    },
    "n318_object": {
      "anyOf": [
        {
          "const": "extracted"
        },
        {
          "const": "no_track"
        }
      ]
    },
    "n320___type": {
      "type": "object",
      "properties": {
        "role": {
          "$ref": "#/$defs/n105_object"
        },
        "contentId": {
          "type": "string"
        },
        "previewUrl": {
          "type": "string"
        }
      },
      "required": [
        "role",
        "contentId",
        "previewUrl"
      ],
      "additionalProperties": false
    },
    "n319_ReadonlyArray": {
      "type": "array",
      "items": {
        "$ref": "#/$defs/n320___type"
      }
    },
    "n321_object": {
      "anyOf": [
        {
          "type": "null"
        },
        {
          "$ref": "#/$defs/n312_Readonly"
        }
      ]
    },
    "n322_Readonly": {
      "type": "object",
      "properties": {
        "ok": {
          "type": "boolean"
        },
        "workflowId": {
          "type": "string"
        },
        "nodeId": {
          "type": "string"
        },
        "workflowRevision": {
          "type": "number"
        },
        "mediaKind": {
          "$ref": "#/$defs/n70_object"
        },
        "fingerprint": {
          "type": "string"
        },
        "imageSize": {
          "type": "string"
        },
        "diagnostics": {
          "$ref": "#/$defs/n323_ReadonlyArray"
        }
      },
      "required": [
        "ok",
        "workflowId",
        "nodeId",
        "workflowRevision",
        "diagnostics"
      ],
      "additionalProperties": false
    },
    "n324_Readonly": {
      "type": "object",
      "properties": {
        "code": {
          "type": "string"
        },
        "message": {
          "type": "string"
        },
        "nodeId": {
          "type": "string"
        },
        "portId": {
          "type": "string"
        },
        "path": {
          "type": "string"
        },
        "edgeId": {
          "type": "string"
        },
        "retryable": {
          "type": "boolean"
        }
      },
      "required": [
        "code",
        "message",
        "nodeId",
        "portId"
      ],
      "additionalProperties": false
    },
    "n323_ReadonlyArray": {
      "type": "array",
      "items": {
        "$ref": "#/$defs/n324_Readonly"
      }
    },
    "n325_NativeRunOutput": {
      "type": "object",
      "properties": {
        "id": {
          "type": "string"
        },
        "revision": {
          "type": "number"
        },
        "updatedAt": {
          "type": "string"
        },
        "nodeId": {
          "type": "string"
        },
        "workflowId": {
          "type": "string"
        },
        "mediaKind": {
          "$ref": "#/$defs/n326_MediaKind"
        },
        "status": {
          "$ref": "#/$defs/n327_GenerationRunStatus"
        },
        "acceptedAt": {
          "type": "string"
        },
        "submissionSequence": {
          "type": "number"
        },
        "commandId": {
          "type": "string"
        },
        "owner": {
          "$ref": "#/$defs/n328_GenerationOwner"
        },
        "purpose": {
          "$ref": "#/$defs/n332_GenerationRunPurpose"
        },
        "retryMode": {
          "$ref": "#/$defs/n333_object"
        },
        "retrySourceRunId": {
          "type": "string"
        },
        "submittedBy": {
          "$ref": "#/$defs/n334_SubmittedBy"
        },
        "expectedNodeRevision": {
          "type": "number"
        },
        "artifactIds": {
          "$ref": "#/$defs/n50_ReadonlyArray"
        },
        "progress": {
          "$ref": "#/$defs/n335_Readonly"
        },
        "execution": {
          "$ref": "#/$defs/n338_Readonly"
        },
        "textAdoption": {
          "$ref": "#/$defs/n339_GenerationTextAdoptionOutcome"
        },
        "cancellationReason": {
          "$ref": "#/$defs/n340_object"
        },
        "interruptionReason": {
          "type": "string"
        },
        "completedAt": {
          "type": "string"
        },
        "error": {
          "$ref": "#/$defs/n341_Pick"
        },
        "outputSummary": {
          "$ref": "#/$defs/n345___type"
        }
      },
      "required": [
        "id",
        "revision",
        "updatedAt",
        "nodeId",
        "workflowId",
        "mediaKind",
        "status",
        "acceptedAt",
        "submissionSequence",
        "commandId",
        "submittedBy",
        "expectedNodeRevision",
        "artifactIds"
      ],
      "additionalProperties": false
    },
    "n326_MediaKind": {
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
    "n327_GenerationRunStatus": {
      "anyOf": [
        {
          "const": "failed"
        },
        {
          "const": "running"
        },
        {
          "const": "succeeded"
        },
        {
          "const": "cancelled"
        },
        {
          "const": "accepted"
        },
        {
          "const": "preparing"
        },
        {
          "const": "prepared"
        },
        {
          "const": "submitting"
        },
        {
          "const": "submission_unknown"
        },
        {
          "const": "queued"
        },
        {
          "const": "finalizing"
        },
        {
          "const": "interrupted"
        }
      ]
    },
    "n329_Readonly": {
      "type": "object",
      "properties": {
        "kind": {
          "const": "canvas"
        },
        "workspaceItemId": {
          "type": "string"
        },
        "workflowId": {
          "type": "string"
        },
        "nodeId": {
          "type": "string"
        }
      },
      "required": [
        "kind",
        "workspaceItemId",
        "workflowId",
        "nodeId"
      ],
      "additionalProperties": false
    },
    "n330_Readonly": {
      "type": "object",
      "properties": {
        "kind": {
          "const": "chat"
        },
        "workspaceItemId": {
          "type": "string"
        },
        "messageId": {
          "type": "string"
        }
      },
      "required": [
        "kind",
        "workspaceItemId",
        "messageId"
      ],
      "additionalProperties": false
    },
    "n331_Readonly": {
      "type": "object",
      "properties": {
        "kind": {
          "const": "storyboard"
        },
        "bookId": {
          "type": "string"
        },
        "rowId": {
          "type": "string"
        },
        "columnId": {
          "type": "string"
        },
        "cellId": {
          "type": "string"
        }
      },
      "required": [
        "kind",
        "bookId",
        "rowId",
        "columnId",
        "cellId"
      ],
      "additionalProperties": false
    },
    "n328_GenerationOwner": {
      "anyOf": [
        {
          "$ref": "#/$defs/n329_Readonly"
        },
        {
          "$ref": "#/$defs/n330_Readonly"
        },
        {
          "$ref": "#/$defs/n331_Readonly"
        }
      ]
    },
    "n332_GenerationRunPurpose": {
      "anyOf": [
        {
          "const": "generation"
        },
        {
          "const": "asset_adoption"
        },
        {
          "const": "result_transfer"
        }
      ]
    },
    "n333_object": {
      "anyOf": [
        {
          "const": "current_node_configuration"
        },
        {
          "const": "same_snapshot"
        }
      ]
    },
    "n334_SubmittedBy": {
      "anyOf": [
        {
          "const": "recovery"
        },
        {
          "const": "retry"
        },
        {
          "const": "user"
        }
      ]
    },
    "n335_Readonly": {
      "type": "object",
      "properties": {
        "percent": {
          "type": "number"
        },
        "source": {
          "$ref": "#/$defs/n336_object"
        },
        "phase": {
          "$ref": "#/$defs/n337_GenerationRunProgressPhase"
        },
        "providerPercent": {
          "type": "number"
        },
        "updatedAt": {
          "type": "string"
        }
      },
      "required": [
        "percent",
        "source",
        "phase",
        "updatedAt"
      ],
      "additionalProperties": false
    },
    "n336_object": {
      "anyOf": [
        {
          "const": "provider"
        },
        {
          "const": "lifecycle"
        }
      ]
    },
    "n337_GenerationRunProgressPhase": {
      "anyOf": [
        {
          "const": "running"
        },
        {
          "const": "accepted"
        },
        {
          "const": "preparing"
        },
        {
          "const": "submitting"
        },
        {
          "const": "queued"
        },
        {
          "const": "finalizing"
        },
        {
          "const": "completed"
        }
      ]
    },
    "n338_Readonly": {
      "type": "object",
      "properties": {
        "localActive": {
          "type": "boolean"
        },
        "canCancel": {
          "type": "boolean"
        },
        "canRecoverLocal": {
          "type": "boolean"
        },
        "canQueryProvider": {
          "type": "boolean"
        }
      },
      "required": [
        "localActive",
        "canCancel",
        "canRecoverLocal",
        "canQueryProvider"
      ],
      "additionalProperties": false
    },
    "n339_GenerationTextAdoptionOutcome": {
      "anyOf": [
        {
          "const": "applied"
        },
        {
          "const": "user_edited"
        },
        {
          "const": "superseded"
        },
        {
          "const": "target_deleted"
        },
        {
          "const": "storage_pending"
        }
      ]
    },
    "n340_object": {
      "anyOf": [
        {
          "const": "user"
        },
        {
          "const": "superseded"
        },
        {
          "const": "shutdown"
        }
      ]
    },
    "n341_Pick": {
      "type": "object",
      "properties": {
        "code": {
          "type": "string"
        },
        "message": {
          "type": "string"
        },
        "retryable": {
          "type": "boolean"
        },
        "recoveryAvailable": {
          "type": "boolean"
        },
        "providerFailureCategory": {
          "$ref": "#/$defs/n342_object"
        },
        "providerDiagnosticCategory": {
          "$ref": "#/$defs/n343_object"
        },
        "contractPath": {
          "type": "string"
        },
        "contractExpected": {
          "type": "string"
        },
        "outputSize": {
          "$ref": "#/$defs/n344_Readonly"
        }
      },
      "required": [
        "code",
        "message",
        "retryable"
      ],
      "additionalProperties": false
    },
    "n342_object": {
      "anyOf": [
        {
          "const": "authorization"
        },
        {
          "const": "quota"
        },
        {
          "const": "network"
        },
        {
          "const": "request_rejected"
        }
      ]
    },
    "n343_object": {
      "anyOf": [
        {
          "const": "authorization"
        },
        {
          "const": "quota"
        },
        {
          "const": "network"
        },
        {
          "const": "request_rejected"
        },
        {
          "const": "provider_input_rejected"
        },
        {
          "const": "provider_protocol"
        },
        {
          "const": "model_unavailable"
        }
      ]
    },
    "n344_Readonly": {
      "type": "object",
      "properties": {
        "expectedWidth": {
          "type": "number"
        },
        "expectedHeight": {
          "type": "number"
        },
        "actualWidth": {
          "type": "number"
        },
        "actualHeight": {
          "type": "number"
        }
      },
      "required": [
        "expectedWidth",
        "expectedHeight",
        "actualWidth",
        "actualHeight"
      ],
      "additionalProperties": false
    },
    "n345___type": {
      "type": "object",
      "properties": {
        "failedOutputCount": {
          "type": "number"
        }
      },
      "required": [
        "failedOutputCount"
      ],
      "additionalProperties": false
    },
    "n347_Readonly": {
      "type": "object",
      "properties": {
        "ok": {
          "const": false
        },
        "code": {
          "$ref": "#/$defs/n348_CanvasAssetBindingFailureCode"
        }
      },
      "required": [
        "ok",
        "code"
      ],
      "additionalProperties": false
    },
    "n348_CanvasAssetBindingFailureCode": {
      "anyOf": [
        {
          "const": "asset_not_found"
        },
        {
          "const": "asset_type_mismatch"
        },
        {
          "const": "asset_content_unreadable"
        },
        {
          "const": "asset_identity_invalid"
        },
        {
          "const": "asset_identity_unavailable"
        },
        {
          "const": "asset_metadata_unavailable"
        },
        {
          "const": "workflow_revision_conflict"
        },
        {
          "const": "node_not_found"
        },
        {
          "const": "asset_binding_conflict"
        }
      ]
    },
    "n349_object": {
      "type": "object",
      "properties": {
        "ok": {
          "const": true
        },
        "workflowId": {
          "type": "string"
        },
        "workflowRevision": {
          "type": "number"
        },
        "nodeId": {
          "type": "string"
        },
        "assetId": {
          "type": "string"
        },
        "adoptedCandidate": {
          "$ref": "#/$defs/n350___type"
        }
      },
      "required": [
        "ok",
        "workflowId",
        "workflowRevision",
        "nodeId",
        "assetId"
      ],
      "additionalProperties": false
    },
    "n350___type": {
      "type": "object",
      "properties": {
        "runId": {
          "type": "string"
        },
        "artifactId": {
          "type": "string"
        },
        "active": {
          "type": "boolean"
        }
      },
      "required": [
        "runId",
        "artifactId",
        "active"
      ],
      "additionalProperties": false
    },
    "n346_NativeCanvasAssetBindingResult": {
      "anyOf": [
        {
          "$ref": "#/$defs/n347_Readonly"
        },
        {
          "$ref": "#/$defs/n349_object"
        }
      ]
    },
    "n352_Readonly": {
      "type": "object",
      "properties": {
        "ok": {
          "const": true
        },
        "workflowId": {
          "type": "string"
        },
        "workflowRevision": {
          "type": "number"
        },
        "nodeId": {
          "type": "string"
        },
        "assetId": {
          "type": "string"
        }
      },
      "required": [
        "ok",
        "workflowId",
        "workflowRevision",
        "nodeId",
        "assetId"
      ],
      "additionalProperties": false
    },
    "n353_Readonly": {
      "type": "object",
      "properties": {
        "ok": {
          "const": false
        },
        "code": {
          "$ref": "#/$defs/n354_CanvasAssetDetachFailureCode"
        }
      },
      "required": [
        "ok",
        "code"
      ],
      "additionalProperties": false
    },
    "n354_CanvasAssetDetachFailureCode": {
      "anyOf": [
        {
          "const": "workflow_revision_conflict"
        },
        {
          "const": "node_not_found"
        },
        {
          "const": "asset_binding_conflict"
        },
        {
          "const": "asset_not_bound"
        },
        {
          "const": "selection_revision_conflict"
        },
        {
          "const": "asset_detach_failed"
        }
      ]
    },
    "n351_DetachCanvasAssetResult": {
      "anyOf": [
        {
          "$ref": "#/$defs/n352_Readonly"
        },
        {
          "$ref": "#/$defs/n353_Readonly"
        }
      ]
    },
    "n355___type": {
      "type": "object",
      "properties": {
        "workspaceItemId": {
          "type": "string"
        },
        "taskId": {
          "type": "string"
        },
        "workflowId": {
          "type": "string"
        },
        "workflowRevision": {
          "type": "number"
        }
      },
      "required": [
        "workspaceItemId",
        "taskId"
      ],
      "additionalProperties": false
    },
    "n357_object": {
      "type": "object",
      "properties": {
        "id": {
          "type": "string"
        },
        "kind": {
          "$ref": "#/$defs/n358_CreativeEntityKind"
        },
        "projectId": {
          "$ref": "#/$defs/n359_object"
        },
        "revision": {
          "type": "number"
        },
        "value": {
          "$ref": "#/$defs/n360___type"
        },
        "createdAt": {
          "type": "string"
        },
        "updatedAt": {
          "type": "string"
        },
        "workflowId": {
          "type": "string"
        }
      },
      "required": [
        "id",
        "kind",
        "revision",
        "value",
        "createdAt",
        "updatedAt"
      ],
      "additionalProperties": false
    },
    "n358_CreativeEntityKind": {
      "anyOf": [
        {
          "const": "settings"
        },
        {
          "const": "document"
        },
        {
          "const": "project"
        },
        {
          "const": "workspace"
        },
        {
          "const": "session"
        },
        {
          "const": "task"
        },
        {
          "const": "link"
        },
        {
          "const": "work"
        },
        {
          "const": "operation"
        },
        {
          "const": "extension"
        },
        {
          "const": "lease"
        },
        {
          "const": "continuation"
        },
        {
          "const": "observation"
        }
      ]
    },
    "n359_object": {
      "type": "string"
    },
    "n360___type": {
      "type": "object",
      "properties": {
        "workspaceItemId": {
          "type": "string"
        },
        "taskKind": {
          "$ref": "#/$defs/n361_object"
        },
        "sortOrder": {
          "type": "number"
        },
        "operationId": {
          "type": "string"
        },
        "phase": {
          "$ref": "#/$defs/n362_object"
        },
        "title": {
          "type": "string"
        },
        "sessionId": {
          "type": "string"
        }
      },
      "required": [
        "workspaceItemId",
        "taskKind",
        "sortOrder",
        "operationId",
        "phase"
      ],
      "additionalProperties": false
    },
    "n361_object": {
      "anyOf": [
        {
          "const": "canvas"
        },
        {
          "const": "chat"
        }
      ]
    },
    "n362_object": {
      "anyOf": [
        {
          "const": "prepared"
        },
        {
          "const": "committed"
        }
      ]
    },
    "n356_Array": {
      "type": "array",
      "items": {
        "$ref": "#/$defs/n357_object"
      }
    },
    "n363_LibraryPageOutput": {
      "type": "object",
      "properties": {
        "revision": {
          "type": "number"
        },
        "scope": {
          "$ref": "#/$defs/n364_LibraryScope"
        },
        "folders": {
          "$ref": "#/$defs/n367_ReadonlyArray"
        },
        "total": {
          "type": "number"
        },
        "nextCursor": {
          "type": "string"
        },
        "searchScope": {
          "const": "known-library"
        },
        "items": {
          "$ref": "#/$defs/n370_ReadonlyArray"
        }
      },
      "required": [
        "revision",
        "scope",
        "folders",
        "total",
        "searchScope",
        "items"
      ],
      "additionalProperties": false
    },
    "n365_Readonly": {
      "type": "object",
      "properties": {
        "kind": {
          "const": "local"
        }
      },
      "required": [
        "kind"
      ],
      "additionalProperties": false
    },
    "n366_Readonly": {
      "type": "object",
      "properties": {
        "kind": {
          "const": "cloud"
        },
        "connectionId": {
          "type": "string"
        }
      },
      "required": [
        "kind",
        "connectionId"
      ],
      "additionalProperties": false
    },
    "n364_LibraryScope": {
      "anyOf": [
        {
          "$ref": "#/$defs/n365_Readonly"
        },
        {
          "$ref": "#/$defs/n366_Readonly"
        }
      ]
    },
    "n368_Readonly": {
      "type": "object",
      "properties": {
        "id": {
          "type": "string"
        },
        "name": {
          "type": "string"
        },
        "scope": {
          "$ref": "#/$defs/n364_LibraryScope"
        },
        "parentId": {
          "$ref": "#/$defs/n369_object"
        },
        "position": {
          "type": "number"
        },
        "revision": {
          "type": "number"
        }
      },
      "required": [
        "id",
        "name",
        "scope",
        "parentId",
        "position",
        "revision"
      ],
      "additionalProperties": false
    },
    "n369_object": {
      "anyOf": [
        {
          "type": "null"
        },
        {
          "type": "string"
        }
      ]
    },
    "n367_ReadonlyArray": {
      "type": "array",
      "items": {
        "$ref": "#/$defs/n368_Readonly"
      }
    },
    "n371___type": {
      "type": "object",
      "properties": {
        "entry": {
          "$ref": "#/$defs/n372_LibraryEntryOutput"
        },
        "placement": {
          "$ref": "#/$defs/n388_Readonly"
        }
      },
      "required": [
        "entry",
        "placement"
      ],
      "additionalProperties": false
    },
    "n372_LibraryEntryOutput": {
      "type": "object",
      "properties": {
        "id": {
          "type": "string"
        },
        "revision": {
          "type": "number"
        },
        "createdAt": {
          "type": "string"
        },
        "updatedAt": {
          "type": "string"
        },
        "width": {
          "type": "number"
        },
        "height": {
          "type": "number"
        },
        "source": {
          "$ref": "#/$defs/n373_LibrarySourceRef"
        },
        "durationMs": {
          "type": "number"
        },
        "availability": {
          "$ref": "#/$defs/n383_object"
        },
        "mimeType": {
          "type": "string"
        },
        "sizeBytes": {
          "type": "number"
        },
        "categories": {
          "$ref": "#/$defs/n384_ReadonlyArray"
        },
        "legacyRegistrationUnavailable": {
          "type": "boolean"
        },
        "contentKind": {
          "$ref": "#/$defs/n385_object"
        },
        "title": {
          "type": "string"
        },
        "previewState": {
          "$ref": "#/$defs/n386_LibraryPreviewStatus"
        },
        "originalFileExtension": {
          "$ref": "#/$defs/n359_object"
        },
        "recordedOrigin": {
          "$ref": "#/$defs/n387_object"
        }
      },
      "required": [
        "id",
        "revision",
        "createdAt",
        "updatedAt",
        "source",
        "availability",
        "contentKind",
        "title"
      ],
      "additionalProperties": false
    },
    "n374_Readonly": {
      "type": "object",
      "properties": {
        "kind": {
          "const": "legacy_asset"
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
    "n375_Readonly": {
      "type": "object",
      "properties": {
        "kind": {
          "const": "text_item"
        },
        "textItemId": {
          "type": "string"
        }
      },
      "required": [
        "kind",
        "textItemId"
      ],
      "additionalProperties": false
    },
    "n376_Readonly": {
      "type": "object",
      "properties": {
        "kind": {
          "const": "generation_artifact"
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
    "n377_Readonly": {
      "type": "object",
      "properties": {
        "kind": {
          "const": "legacy_image_artifact"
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
    "n378_Readonly": {
      "type": "object",
      "properties": {
        "kind": {
          "const": "legacy_video_task"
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
    "n379_Readonly": {
      "type": "object",
      "properties": {
        "kind": {
          "const": "imported_result"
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
    "n380_Readonly": {
      "type": "object",
      "properties": {
        "kind": {
          "const": "managed_file"
        },
        "fileId": {
          "type": "string"
        }
      },
      "required": [
        "kind",
        "fileId"
      ],
      "additionalProperties": false
    },
    "n381_Readonly": {
      "type": "object",
      "properties": {
        "kind": {
          "const": "creative_text"
        },
        "fileId": {
          "type": "string"
        }
      },
      "required": [
        "kind",
        "fileId"
      ],
      "additionalProperties": false
    },
    "n382_Readonly": {
      "type": "object",
      "properties": {
        "kind": {
          "const": "director_export"
        },
        "exportId": {
          "type": "string"
        }
      },
      "required": [
        "kind",
        "exportId"
      ],
      "additionalProperties": false
    },
    "n373_LibrarySourceRef": {
      "anyOf": [
        {
          "$ref": "#/$defs/n374_Readonly"
        },
        {
          "$ref": "#/$defs/n375_Readonly"
        },
        {
          "$ref": "#/$defs/n376_Readonly"
        },
        {
          "$ref": "#/$defs/n377_Readonly"
        },
        {
          "$ref": "#/$defs/n378_Readonly"
        },
        {
          "$ref": "#/$defs/n379_Readonly"
        },
        {
          "$ref": "#/$defs/n380_Readonly"
        },
        {
          "$ref": "#/$defs/n381_Readonly"
        },
        {
          "$ref": "#/$defs/n382_Readonly"
        }
      ]
    },
    "n383_object": {
      "anyOf": [
        {
          "const": "missing"
        },
        {
          "const": "available"
        },
        {
          "const": "unknown"
        },
        {
          "const": "remote"
        }
      ]
    },
    "n384_ReadonlyArray": {
      "type": "array",
      "items": {
        "const": "portrait"
      }
    },
    "n385_object": {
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
          "const": "file"
        }
      ]
    },
    "n386_LibraryPreviewStatus": {
      "anyOf": [
        {
          "const": "missing"
        },
        {
          "const": "ready"
        },
        {
          "const": "failed"
        },
        {
          "const": "remote"
        },
        {
          "const": "unsupported"
        },
        {
          "const": "unverified"
        },
        {
          "const": "unreadable"
        },
        {
          "const": "remote-unavailable"
        }
      ]
    },
    "n387_object": {
      "anyOf": [
        {
          "const": "local"
        },
        {
          "const": "cloud"
        }
      ]
    },
    "n388_Readonly": {
      "type": "object",
      "properties": {
        "id": {
          "type": "string"
        },
        "entryId": {
          "type": "string"
        },
        "scope": {
          "$ref": "#/$defs/n364_LibraryScope"
        },
        "folderId": {
          "$ref": "#/$defs/n369_object"
        },
        "revision": {
          "type": "number"
        },
        "deletedAt": {
          "type": "string"
        }
      },
      "required": [
        "id",
        "entryId",
        "scope",
        "folderId",
        "revision"
      ],
      "additionalProperties": false
    },
    "n370_ReadonlyArray": {
      "type": "array",
      "items": {
        "$ref": "#/$defs/n371___type"
      }
    },
    "n389_Readonly": {
      "type": "object",
      "properties": {
        "category": {
          "const": "portrait"
        },
        "id": {
          "type": "string"
        },
        "scope": {
          "$ref": "#/$defs/n364_LibraryScope"
        },
        "folderId": {
          "$ref": "#/$defs/n369_object"
        },
        "state": {
          "$ref": "#/$defs/n390_object"
        },
        "items": {
          "$ref": "#/$defs/n391_ReadonlyArray"
        },
        "createdAt": {
          "type": "string"
        },
        "updatedAt": {
          "type": "string"
        },
        "cancelRequested": {
          "type": "boolean"
        }
      },
      "required": [
        "id",
        "scope",
        "folderId",
        "state",
        "items",
        "createdAt",
        "updatedAt",
        "cancelRequested"
      ],
      "additionalProperties": false
    },
    "n390_object": {
      "anyOf": [
        {
          "const": "running"
        },
        {
          "const": "cancelled"
        },
        {
          "const": "interrupted"
        },
        {
          "const": "completed"
        },
        {
          "const": "partial"
        }
      ]
    },
    "n392_Readonly": {
      "type": "object",
      "properties": {
        "id": {
          "type": "string"
        },
        "name": {
          "type": "string"
        },
        "state": {
          "$ref": "#/$defs/n393_LibraryImportItemState"
        },
        "progress": {
          "type": "number"
        },
        "entryId": {
          "type": "string"
        },
        "placementId": {
          "type": "string"
        },
        "entryRevision": {
          "type": "number"
        },
        "reusedExisting": {
          "type": "boolean"
        },
        "errorCode": {
          "type": "string"
        },
        "retryable": {
          "type": "boolean"
        },
        "reason": {
          "$ref": "#/$defs/n394_object"
        }
      },
      "required": [
        "id",
        "name",
        "state"
      ],
      "additionalProperties": false
    },
    "n393_LibraryImportItemState": {
      "anyOf": [
        {
          "const": "uploading"
        },
        {
          "const": "failed"
        },
        {
          "const": "succeeded"
        },
        {
          "const": "cancelled"
        },
        {
          "const": "preparing"
        },
        {
          "const": "queued"
        },
        {
          "const": "registering"
        },
        {
          "const": "not_started"
        }
      ]
    },
    "n394_object": {
      "anyOf": [
        {
          "const": "interrupted"
        },
        {
          "const": "paused"
        },
        {
          "const": "batch_limit"
        },
        {
          "const": "source_unavailable"
        }
      ]
    },
    "n391_ReadonlyArray": {
      "type": "array",
      "items": {
        "$ref": "#/$defs/n392_Readonly"
      }
    },
    "n395_LibraryPreviewOutput": {
      "type": "object",
      "properties": {
        "kind": {
          "$ref": "#/$defs/n385_object"
        },
        "text": {
          "type": "string"
        },
        "format": {
          "$ref": "#/$defs/n396_object"
        },
        "previewError": {
          "$ref": "#/$defs/n397_object"
        },
        "warning": {
          "$ref": "#/$defs/n398_object"
        },
        "entry": {
          "$ref": "#/$defs/n372_LibraryEntryOutput"
        }
      },
      "required": [
        "kind",
        "entry"
      ],
      "additionalProperties": false
    },
    "n396_object": {
      "anyOf": [
        {
          "const": "markdown"
        },
        {
          "const": "plain"
        }
      ]
    },
    "n397_object": {
      "anyOf": [
        {
          "const": "size-limit"
        },
        {
          "const": "content-mismatch"
        }
      ]
    },
    "n398_object": {
      "anyOf": [
        {
          "const": "remote-unavailable"
        },
        {
          "const": "remote-content"
        },
        {
          "const": "missing-content"
        },
        {
          "const": "download-only"
        },
        {
          "const": "unreadable-content"
        },
        {
          "const": "preview-unavailable"
        }
      ]
    },
    "n399___type": {
      "type": "object",
      "properties": {
        "cancelled": {
          "type": "boolean"
        }
      },
      "required": [
        "cancelled"
      ],
      "additionalProperties": false
    },
    "n400_LibraryAssetOutput": {
      "type": "object",
      "properties": {
        "id": {
          "type": "string"
        },
        "name": {
          "type": "string"
        },
        "createdAt": {
          "type": "string"
        },
        "updatedAt": {
          "type": "string"
        },
        "width": {
          "type": "number"
        },
        "height": {
          "type": "number"
        },
        "contentHash": {
          "type": "string"
        },
        "status": {
          "$ref": "#/$defs/n74_AssetStatus"
        },
        "mimeType": {
          "type": "string"
        },
        "sizeBytes": {
          "type": "number"
        },
        "error": {
          "type": "string"
        },
        "assetType": {
          "$ref": "#/$defs/n401_AssetType"
        },
        "sourceType": {
          "$ref": "#/$defs/n402_AssetSourceType"
        },
        "libraryKind": {
          "$ref": "#/$defs/n403_AssetLibraryKind"
        },
        "videoInputMediaFacts": {
          "$ref": "#/$defs/n404_Readonly"
        },
        "directorExportId": {
          "type": "string"
        },
        "librarySelection": {
          "$ref": "#/$defs/n405_Readonly"
        },
        "libraryOrigin": {
          "$ref": "#/$defs/n406_object"
        },
        "originalAvailability": {
          "$ref": "#/$defs/n407_object"
        }
      },
      "required": [
        "id",
        "name",
        "status",
        "assetType"
      ],
      "additionalProperties": false
    },
    "n401_AssetType": {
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
    "n402_AssetSourceType": {
      "anyOf": [
        {
          "const": "remote"
        },
        {
          "const": "local_file"
        }
      ]
    },
    "n403_AssetLibraryKind": {
      "anyOf": [
        {
          "const": "public_url"
        },
        {
          "const": "local"
        },
        {
          "const": "virtual_human"
        }
      ]
    },
    "n404_Readonly": {
      "type": "object",
      "properties": {
        "mimeType": {
          "type": "string"
        },
        "sizeBytes": {
          "type": "number"
        },
        "width": {
          "type": "number"
        },
        "height": {
          "type": "number"
        },
        "durationSeconds": {
          "type": "number"
        },
        "framesPerSecond": {
          "type": "number"
        },
        "codec": {
          "type": "string"
        }
      },
      "required": [
        "mimeType",
        "sizeBytes"
      ],
      "additionalProperties": false
    },
    "n405_Readonly": {
      "type": "object",
      "properties": {
        "entryId": {
          "type": "string"
        },
        "placementId": {
          "type": "string"
        },
        "origin": {
          "$ref": "#/$defs/n406_object"
        },
        "connectionId": {
          "type": "string"
        }
      },
      "required": [
        "entryId",
        "placementId",
        "origin"
      ],
      "additionalProperties": false
    },
    "n406_object": {
      "anyOf": [
        {
          "const": "local"
        },
        {
          "const": "cloud"
        }
      ]
    },
    "n407_object": {
      "anyOf": [
        {
          "const": "missing"
        },
        {
          "const": "available"
        },
        {
          "const": "unknown"
        }
      ]
    },
    "n408_Readonly": {
      "type": "object",
      "properties": {
        "operationId": {
          "type": "string"
        },
        "revision": {
          "type": "number"
        },
        "folderId": {
          "type": "string"
        },
        "changedPlacementIds": {
          "$ref": "#/$defs/n50_ReadonlyArray"
        }
      },
      "required": [
        "operationId",
        "revision",
        "changedPlacementIds"
      ],
      "additionalProperties": false
    },
    "n409_Array": {
      "type": "array",
      "items": {
        "$ref": "#/$defs/n389_Readonly"
      }
    },
    "n410_TemplatePageOutput": {
      "type": "object",
      "properties": {
        "revision": {
          "type": "number"
        },
        "folders": {
          "$ref": "#/$defs/n411_ReadonlyArray"
        },
        "total": {
          "type": "number"
        },
        "nextCursor": {
          "type": "string"
        },
        "items": {
          "$ref": "#/$defs/n413_ReadonlyArray"
        }
      },
      "required": [
        "revision",
        "folders",
        "total",
        "items"
      ],
      "additionalProperties": false
    },
    "n412_Readonly": {
      "type": "object",
      "properties": {
        "id": {
          "type": "string"
        },
        "name": {
          "type": "string"
        },
        "parentId": {
          "$ref": "#/$defs/n369_object"
        },
        "position": {
          "type": "number"
        },
        "revision": {
          "type": "number"
        }
      },
      "required": [
        "id",
        "name",
        "parentId",
        "position",
        "revision"
      ],
      "additionalProperties": false
    },
    "n411_ReadonlyArray": {
      "type": "array",
      "items": {
        "$ref": "#/$defs/n412_Readonly"
      }
    },
    "n414_TemplateSummaryOutput": {
      "type": "object",
      "properties": {
        "id": {
          "type": "string"
        },
        "version": {
          "type": "number"
        },
        "revision": {
          "type": "number"
        },
        "createdAt": {
          "type": "string"
        },
        "updatedAt": {
          "type": "string"
        },
        "kind": {
          "$ref": "#/$defs/n415_WorkbenchTemplateKind"
        },
        "description": {
          "type": "string"
        },
        "title": {
          "type": "string"
        },
        "folderId": {
          "$ref": "#/$defs/n369_object"
        },
        "deletedAt": {
          "type": "string"
        },
        "tags": {
          "$ref": "#/$defs/n50_ReadonlyArray"
        },
        "favorite": {
          "type": "boolean"
        },
        "legacyCompatibility": {
          "type": "boolean"
        },
        "previewText": {
          "type": "string"
        },
        "nodeCount": {
          "type": "number"
        },
        "outputCount": {
          "type": "number"
        },
        "requiredSlotCount": {
          "type": "number"
        }
      },
      "required": [
        "id",
        "version",
        "revision",
        "createdAt",
        "updatedAt",
        "kind",
        "description",
        "title",
        "folderId",
        "tags",
        "favorite",
        "legacyCompatibility"
      ],
      "additionalProperties": false
    },
    "n415_WorkbenchTemplateKind": {
      "anyOf": [
        {
          "const": "prompt"
        },
        {
          "const": "canvas"
        }
      ]
    },
    "n413_ReadonlyArray": {
      "type": "array",
      "items": {
        "$ref": "#/$defs/n414_TemplateSummaryOutput"
      }
    },
    "n416_TemplateDetailOutput": {
      "type": "object",
      "properties": {
        "prompt": {
          "type": "string"
        },
        "sequenceVersionDiff": {
          "$ref": "#/$defs/n417_SequenceTemplateVersionDiff"
        },
        "template": {
          "$ref": "#/$defs/n414_TemplateSummaryOutput"
        },
        "canvas": {
          "$ref": "#/$defs/n438_TemplateVersionOutput"
        },
        "versions": {
          "$ref": "#/$defs/n450_ReadonlyArray"
        }
      },
      "required": [
        "template",
        "versions"
      ],
      "additionalProperties": false
    },
    "n418_Readonly": {
      "type": "object",
      "properties": {
        "fromVersion": {
          "type": "number"
        },
        "toVersion": {
          "type": "number"
        },
        "status": {
          "const": "unavailable"
        }
      },
      "required": [
        "fromVersion",
        "toVersion",
        "status"
      ],
      "additionalProperties": false
    },
    "n419_Readonly": {
      "type": "object",
      "properties": {
        "fromVersion": {
          "type": "number"
        },
        "toVersion": {
          "type": "number"
        },
        "status": {
          "const": "compared"
        },
        "durationMs": {
          "$ref": "#/$defs/n420_Readonly"
        },
        "clips": {
          "$ref": "#/$defs/n421_ReadonlyArray"
        },
        "slots": {
          "$ref": "#/$defs/n426_ReadonlyArray"
        },
        "audioClips": {
          "$ref": "#/$defs/n432_ReadonlyArray"
        },
        "subtitleCues": {
          "$ref": "#/$defs/n435_ReadonlyArray"
        }
      },
      "required": [
        "fromVersion",
        "toVersion",
        "status",
        "durationMs",
        "clips",
        "slots"
      ],
      "additionalProperties": false
    },
    "n420_Readonly": {
      "type": "object",
      "properties": {
        "before": {
          "type": "number"
        },
        "after": {
          "type": "number"
        }
      },
      "required": [
        "before",
        "after"
      ],
      "additionalProperties": false
    },
    "n422_Readonly": {
      "type": "object",
      "properties": {
        "position": {
          "type": "number"
        },
        "before": {
          "$ref": "#/$defs/n423_SequenceTemplateClipTiming"
        },
        "after": {
          "$ref": "#/$defs/n423_SequenceTemplateClipTiming"
        }
      },
      "required": [
        "position"
      ],
      "additionalProperties": false
    },
    "n424_object": {
      "type": "object",
      "properties": {
        "slot": {
          "type": "number"
        },
        "startMs": {
          "type": "number"
        },
        "inMs": {
          "type": "number"
        },
        "outMs": {
          "type": "number"
        },
        "videoTrack": {
          "type": "number"
        },
        "mediaKind": {
          "const": "video"
        },
        "muted": {
          "type": "boolean"
        }
      },
      "required": [
        "slot",
        "startMs",
        "inMs",
        "outMs",
        "videoTrack",
        "muted"
      ],
      "additionalProperties": false
    },
    "n425_object": {
      "type": "object",
      "properties": {
        "slot": {
          "type": "number"
        },
        "startMs": {
          "type": "number"
        },
        "inMs": {
          "type": "number"
        },
        "outMs": {
          "type": "number"
        },
        "videoTrack": {
          "type": "number"
        },
        "mediaKind": {
          "const": "image"
        }
      },
      "required": [
        "slot",
        "startMs",
        "inMs",
        "outMs",
        "videoTrack",
        "mediaKind"
      ],
      "additionalProperties": false
    },
    "n423_SequenceTemplateClipTiming": {
      "anyOf": [
        {
          "$ref": "#/$defs/n424_object"
        },
        {
          "$ref": "#/$defs/n425_object"
        }
      ]
    },
    "n421_ReadonlyArray": {
      "type": "array",
      "items": {
        "$ref": "#/$defs/n422_Readonly"
      }
    },
    "n427_Readonly": {
      "type": "object",
      "properties": {
        "position": {
          "type": "number"
        },
        "before": {
          "$ref": "#/$defs/n428_SequenceTemplateDiffSlot"
        },
        "after": {
          "$ref": "#/$defs/n428_SequenceTemplateDiffSlot"
        }
      },
      "required": [
        "position"
      ],
      "additionalProperties": false
    },
    "n429_Readonly": {
      "type": "object",
      "properties": {
        "label": {
          "type": "string"
        },
        "mediaKind": {
          "$ref": "#/$defs/n430_object"
        },
        "minDurationMs": {
          "type": "number"
        }
      },
      "required": [
        "label",
        "minDurationMs"
      ],
      "additionalProperties": false
    },
    "n430_object": {
      "anyOf": [
        {
          "const": "video"
        },
        {
          "const": "audio"
        }
      ]
    },
    "n431_Readonly": {
      "type": "object",
      "properties": {
        "label": {
          "type": "string"
        },
        "mediaKind": {
          "const": "image"
        }
      },
      "required": [
        "label",
        "mediaKind"
      ],
      "additionalProperties": false
    },
    "n428_SequenceTemplateDiffSlot": {
      "anyOf": [
        {
          "$ref": "#/$defs/n429_Readonly"
        },
        {
          "$ref": "#/$defs/n431_Readonly"
        }
      ]
    },
    "n426_ReadonlyArray": {
      "type": "array",
      "items": {
        "$ref": "#/$defs/n427_Readonly"
      }
    },
    "n433_Readonly": {
      "type": "object",
      "properties": {
        "position": {
          "type": "number"
        },
        "before": {
          "$ref": "#/$defs/n434_SequenceTemplateAudioClipTiming"
        },
        "after": {
          "$ref": "#/$defs/n434_SequenceTemplateAudioClipTiming"
        }
      },
      "required": [
        "position"
      ],
      "additionalProperties": false
    },
    "n434_SequenceTemplateAudioClipTiming": {
      "type": "object",
      "properties": {
        "slot": {
          "type": "number"
        },
        "startMs": {
          "type": "number"
        },
        "inMs": {
          "type": "number"
        },
        "outMs": {
          "type": "number"
        },
        "audioTrack": {
          "type": "number"
        },
        "muted": {
          "type": "boolean"
        }
      },
      "required": [
        "slot",
        "startMs",
        "inMs",
        "outMs",
        "audioTrack",
        "muted"
      ],
      "additionalProperties": false
    },
    "n432_ReadonlyArray": {
      "type": "array",
      "items": {
        "$ref": "#/$defs/n433_Readonly"
      }
    },
    "n436_Readonly": {
      "type": "object",
      "properties": {
        "position": {
          "type": "number"
        },
        "before": {
          "$ref": "#/$defs/n437_Readonly"
        },
        "after": {
          "$ref": "#/$defs/n437_Readonly"
        }
      },
      "required": [
        "position"
      ],
      "additionalProperties": false
    },
    "n437_Readonly": {
      "type": "object",
      "properties": {
        "subtitleTrack": {
          "type": "number"
        },
        "startMs": {
          "type": "number"
        },
        "endMs": {
          "type": "number"
        },
        "text": {
          "type": "string"
        }
      },
      "required": [
        "subtitleTrack",
        "startMs",
        "endMs",
        "text"
      ],
      "additionalProperties": false
    },
    "n435_ReadonlyArray": {
      "type": "array",
      "items": {
        "$ref": "#/$defs/n436_Readonly"
      }
    },
    "n417_SequenceTemplateVersionDiff": {
      "anyOf": [
        {
          "$ref": "#/$defs/n418_Readonly"
        },
        {
          "$ref": "#/$defs/n419_Readonly"
        }
      ]
    },
    "n438_TemplateVersionOutput": {
      "type": "object",
      "properties": {
        "version": {
          "type": "number"
        },
        "createdAt": {
          "type": "string"
        },
        "templateId": {
          "type": "string"
        },
        "title": {
          "type": "string"
        },
        "nodeCount": {
          "type": "number"
        },
        "outputCount": {
          "type": "number"
        },
        "edgeCount": {
          "type": "number"
        },
        "originalBytes": {
          "type": "number"
        },
        "includesExamples": {
          "type": "boolean"
        },
        "requiredSlots": {
          "$ref": "#/$defs/n439_ReadonlyArray"
        },
        "externalDependencies": {
          "$ref": "#/$defs/n442_ReadonlyArray"
        },
        "runtimeBindingHints": {
          "$ref": "#/$defs/n447_ReadonlyArray"
        }
      },
      "required": [
        "version",
        "createdAt",
        "templateId",
        "title",
        "nodeCount",
        "outputCount",
        "edgeCount",
        "originalBytes",
        "includesExamples",
        "requiredSlots",
        "externalDependencies",
        "runtimeBindingHints"
      ],
      "additionalProperties": false
    },
    "n440_Readonly": {
      "type": "object",
      "properties": {
        "id": {
          "type": "string"
        },
        "nodeId": {
          "type": "string"
        },
        "field": {
          "type": "string"
        },
        "label": {
          "type": "string"
        },
        "mediaKind": {
          "$ref": "#/$defs/n70_object"
        },
        "required": {
          "type": "boolean"
        },
        "reason": {
          "$ref": "#/$defs/n441_object"
        }
      },
      "required": [
        "id",
        "nodeId",
        "field",
        "label",
        "required",
        "reason"
      ],
      "additionalProperties": false
    },
    "n441_object": {
      "anyOf": [
        {
          "const": "missing_original"
        },
        {
          "const": "example_not_included"
        },
        {
          "const": "rebind_model"
        },
        {
          "const": "rebind_voice"
        },
        {
          "const": "bind_sequence_video"
        },
        {
          "const": "bind_sequence_media"
        }
      ]
    },
    "n439_ReadonlyArray": {
      "type": "array",
      "items": {
        "$ref": "#/$defs/n440_Readonly"
      }
    },
    "n443_Readonly": {
      "type": "object",
      "properties": {
        "id": {
          "type": "string"
        },
        "kind": {
          "$ref": "#/$defs/n444_object"
        },
        "label": {
          "type": "string"
        },
        "reason": {
          "type": "string"
        },
        "references": {
          "$ref": "#/$defs/n445_ReadonlyArray"
        }
      },
      "required": [
        "id",
        "kind",
        "label",
        "reason",
        "references"
      ],
      "additionalProperties": false
    },
    "n444_object": {
      "anyOf": [
        {
          "const": "missing_original"
        },
        {
          "const": "remote_asset"
        },
        {
          "const": "provider_asset"
        },
        {
          "const": "private_link"
        },
        {
          "const": "voice_resource"
        }
      ]
    },
    "n446___type": {
      "type": "object",
      "properties": {
        "nodeId": {
          "type": "string"
        },
        "slot": {
          "type": "string"
        }
      },
      "required": [
        "nodeId",
        "slot"
      ],
      "additionalProperties": false
    },
    "n445_ReadonlyArray": {
      "type": "array",
      "items": {
        "$ref": "#/$defs/n446___type"
      }
    },
    "n442_ReadonlyArray": {
      "type": "array",
      "items": {
        "$ref": "#/$defs/n443_Readonly"
      }
    },
    "n448_Readonly": {
      "type": "object",
      "properties": {
        "nodeId": {
          "type": "string"
        },
        "mediaKind": {
          "$ref": "#/$defs/n449_ImportedResultMedia"
        },
        "providerLabel": {
          "type": "string"
        },
        "modelLabel": {
          "type": "string"
        },
        "requiredCapabilities": {
          "$ref": "#/$defs/n50_ReadonlyArray"
        },
        "requiresVoiceBinding": {
          "type": "boolean"
        }
      },
      "required": [
        "nodeId",
        "mediaKind",
        "requiredCapabilities"
      ],
      "additionalProperties": false
    },
    "n449_ImportedResultMedia": {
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
    "n447_ReadonlyArray": {
      "type": "array",
      "items": {
        "$ref": "#/$defs/n448_Readonly"
      }
    },
    "n450_ReadonlyArray": {
      "type": "array",
      "items": {
        "$ref": "#/$defs/n438_TemplateVersionOutput"
      }
    },
    "n451_Readonly": {
      "type": "object",
      "properties": {
        "destination": {
          "$ref": "#/$defs/n452_ProjectImportDestination"
        },
        "operationId": {
          "type": "string"
        },
        "packageId": {
          "type": "string"
        },
        "title": {
          "type": "string"
        },
        "format": {
          "$ref": "#/$defs/n455_object"
        },
        "unsupportedNodeCount": {
          "type": "number"
        },
        "nodeCount": {
          "type": "number"
        },
        "edgeCount": {
          "type": "number"
        },
        "materialCount": {
          "type": "number"
        },
        "outputCount": {
          "type": "number"
        },
        "originalBytes": {
          "type": "number"
        },
        "externalDependencies": {
          "$ref": "#/$defs/n442_ReadonlyArray"
        },
        "runtimeBindingHints": {
          "$ref": "#/$defs/n447_ReadonlyArray"
        },
        "state": {
          "$ref": "#/$defs/n456_object"
        },
        "published": {
          "$ref": "#/$defs/n457___type"
        }
      },
      "required": [
        "operationId",
        "packageId",
        "title",
        "format",
        "nodeCount",
        "edgeCount",
        "materialCount",
        "outputCount",
        "originalBytes",
        "externalDependencies",
        "runtimeBindingHints",
        "state"
      ],
      "additionalProperties": false
    },
    "n453_Readonly": {
      "type": "object",
      "properties": {
        "kind": {
          "const": "new_canvas"
        }
      },
      "required": [
        "kind"
      ],
      "additionalProperties": false
    },
    "n454_Readonly": {
      "type": "object",
      "properties": {
        "kind": {
          "const": "current_canvas"
        },
        "workspaceItemId": {
          "type": "string"
        },
        "workflowId": {
          "type": "string"
        },
        "expectedRevision": {
          "type": "number"
        }
      },
      "required": [
        "kind",
        "workspaceItemId",
        "workflowId",
        "expectedRevision"
      ],
      "additionalProperties": false
    },
    "n452_ProjectImportDestination": {
      "anyOf": [
        {
          "$ref": "#/$defs/n453_Readonly"
        },
        {
          "$ref": "#/$defs/n454_Readonly"
        }
      ]
    },
    "n455_object": {
      "anyOf": [
        {
          "const": "folder"
        },
        {
          "const": "zip"
        }
      ]
    },
    "n456_object": {
      "anyOf": [
        {
          "const": "failed"
        },
        {
          "const": "cancelled"
        },
        {
          "const": "prepared"
        },
        {
          "const": "published"
        },
        {
          "const": "inspected"
        },
        {
          "const": "allocating"
        },
        {
          "const": "publishing"
        }
      ]
    },
    "n457___type": {
      "type": "object",
      "properties": {
        "workspaceItemId": {
          "type": "string"
        },
        "workflowId": {
          "type": "string"
        }
      },
      "required": [
        "workspaceItemId",
        "workflowId"
      ],
      "additionalProperties": false
    },
    "n458_TemplateSaveOutput": {
      "type": "object",
      "properties": {
        "operationId": {
          "type": "string"
        },
        "state": {
          "$ref": "#/$defs/n459_object"
        },
        "templateId": {
          "type": "string"
        },
        "graphRevision": {
          "$ref": "#/$defs/n460_object"
        },
        "nodeCount": {
          "type": "number"
        },
        "outputCount": {
          "type": "number"
        },
        "edgeCount": {
          "type": "number"
        },
        "originalBytes": {
          "type": "number"
        },
        "includesExamples": {
          "type": "boolean"
        },
        "requiredSlots": {
          "$ref": "#/$defs/n439_ReadonlyArray"
        },
        "externalDependencies": {
          "$ref": "#/$defs/n442_ReadonlyArray"
        },
        "runtimeBindingHints": {
          "$ref": "#/$defs/n447_ReadonlyArray"
        },
        "expectedTemplateRevision": {
          "type": "number"
        },
        "metadata": {
          "$ref": "#/$defs/n461_Readonly"
        },
        "sourceKind": {
          "$ref": "#/$defs/n462_object"
        },
        "avRecipe": {
          "$ref": "#/$defs/n463_Readonly"
        },
        "savedTemplate": {
          "$ref": "#/$defs/n414_TemplateSummaryOutput"
        }
      },
      "required": [
        "operationId",
        "state",
        "graphRevision",
        "nodeCount",
        "outputCount",
        "edgeCount",
        "originalBytes",
        "includesExamples",
        "requiredSlots",
        "externalDependencies",
        "runtimeBindingHints",
        "metadata",
        "sourceKind"
      ],
      "additionalProperties": false
    },
    "n459_object": {
      "anyOf": [
        {
          "const": "cancelled"
        },
        {
          "const": "completed"
        },
        {
          "const": "captured"
        }
      ]
    },
    "n460_object": {
      "anyOf": [
        {
          "type": "null"
        },
        {
          "type": "number"
        }
      ]
    },
    "n461_Readonly": {
      "type": "object",
      "properties": {
        "title": {
          "type": "string"
        },
        "description": {
          "type": "string"
        },
        "tags": {
          "$ref": "#/$defs/n50_ReadonlyArray"
        },
        "favorite": {
          "type": "boolean"
        },
        "folderId": {
          "$ref": "#/$defs/n369_object"
        }
      },
      "required": [
        "title",
        "description",
        "tags",
        "favorite",
        "folderId"
      ],
      "additionalProperties": false
    },
    "n462_object": {
      "anyOf": [
        {
          "const": "canvas"
        },
        {
          "const": "package"
        },
        {
          "const": "blank"
        }
      ]
    },
    "n463_Readonly": {
      "type": "object",
      "properties": {
        "fixedOriginals": {
          "$ref": "#/$defs/n464_ReadonlyArray"
        },
        "subtitles": {
          "$ref": "#/$defs/n466_ReadonlyArray"
        },
        "input": {
          "$ref": "#/$defs/n468___type"
        },
        "clips": {
          "$ref": "#/$defs/n469_ReadonlyArray"
        }
      },
      "required": [
        "fixedOriginals",
        "subtitles",
        "input",
        "clips"
      ],
      "additionalProperties": false
    },
    "n465___type": {
      "type": "object",
      "properties": {
        "label": {
          "type": "string"
        },
        "sha256": {
          "type": "string"
        }
      },
      "required": [
        "label",
        "sha256"
      ],
      "additionalProperties": false
    },
    "n464_ReadonlyArray": {
      "type": "array",
      "items": {
        "$ref": "#/$defs/n465___type"
      }
    },
    "n467___type": {
      "type": "object",
      "properties": {
        "text": {
          "type": "string"
        },
        "startMs": {
          "type": "number"
        },
        "endMs": {
          "type": "number"
        }
      },
      "required": [
        "text",
        "startMs",
        "endMs"
      ],
      "additionalProperties": false
    },
    "n466_ReadonlyArray": {
      "type": "array",
      "items": {
        "$ref": "#/$defs/n467___type"
      }
    },
    "n468___type": {
      "type": "object",
      "properties": {
        "label": {
          "type": "string"
        },
        "minDurationMs": {
          "type": "number"
        },
        "audioTrack": {
          "type": "number"
        }
      },
      "required": [
        "label",
        "minDurationMs",
        "audioTrack"
      ],
      "additionalProperties": false
    },
    "n470_Readonly": {
      "type": "object",
      "properties": {
        "port": {
          "$ref": "#/$defs/n316_object"
        },
        "trackIndex": {
          "type": "number"
        },
        "startMs": {
          "type": "number"
        },
        "inMs": {
          "type": "number"
        },
        "outMs": {
          "type": "number"
        }
      },
      "required": [
        "port",
        "trackIndex",
        "startMs",
        "inMs",
        "outMs"
      ],
      "additionalProperties": false
    },
    "n469_ReadonlyArray": {
      "type": "array",
      "items": {
        "$ref": "#/$defs/n470_Readonly"
      }
    },
    "n471___type": {
      "type": "object",
      "properties": {
        "workspaceItemId": {
          "type": "string"
        },
        "workflow": {
          "$ref": "#/$defs/n0_WorkflowOutput"
        },
        "beforeWorkflow": {
          "$ref": "#/$defs/n0_WorkflowOutput"
        }
      },
      "required": [
        "workspaceItemId",
        "workflow"
      ],
      "additionalProperties": false
    },
    "n472_Readonly": {
      "type": "object",
      "properties": {
        "operationId": {
          "type": "string"
        },
        "workspaceItemId": {
          "type": "string"
        },
        "graphRevision": {
          "type": "number"
        },
        "title": {
          "type": "string"
        },
        "format": {
          "$ref": "#/$defs/n455_object"
        },
        "snapshotCreatedAt": {
          "type": "string"
        },
        "state": {
          "$ref": "#/$defs/n473_object"
        },
        "nodeCount": {
          "type": "number"
        },
        "outputCount": {
          "type": "number"
        },
        "fileCount": {
          "type": "number"
        },
        "originalBytes": {
          "type": "number"
        },
        "totalBytes": {
          "type": "number"
        },
        "originals": {
          "$ref": "#/$defs/n474_ReadonlyArray"
        },
        "offlineComplete": {
          "type": "boolean"
        },
        "externalDependencies": {
          "$ref": "#/$defs/n442_ReadonlyArray"
        },
        "runtimeBindingHints": {
          "$ref": "#/$defs/n447_ReadonlyArray"
        }
      },
      "required": [
        "operationId",
        "workspaceItemId",
        "graphRevision",
        "title",
        "format",
        "snapshotCreatedAt",
        "state",
        "nodeCount",
        "outputCount",
        "fileCount",
        "originalBytes",
        "totalBytes",
        "offlineComplete",
        "externalDependencies",
        "runtimeBindingHints"
      ],
      "additionalProperties": false
    },
    "n473_object": {
      "anyOf": [
        {
          "const": "cancelled"
        },
        {
          "const": "completed"
        },
        {
          "const": "captured"
        },
        {
          "const": "writing"
        }
      ]
    },
    "n475_Readonly": {
      "type": "object",
      "properties": {
        "contentId": {
          "type": "string"
        },
        "label": {
          "type": "string"
        },
        "sha256": {
          "type": "string"
        },
        "sizeBytes": {
          "type": "number"
        },
        "adoptedPorts": {
          "$ref": "#/$defs/n476_ReadonlyArray"
        }
      },
      "required": [
        "contentId",
        "label",
        "sha256",
        "sizeBytes",
        "adoptedPorts"
      ],
      "additionalProperties": false
    },
    "n476_ReadonlyArray": {
      "type": "array",
      "items": {
        "$ref": "#/$defs/n35_EditSequenceOutputPort"
      }
    },
    "n474_ReadonlyArray": {
      "type": "array",
      "items": {
        "$ref": "#/$defs/n475_Readonly"
      }
    },
    "n477___type": {
      "type": "object",
      "properties": {
        "cancelled": {
          "type": "boolean"
        },
        "files": {
          "type": "number"
        },
        "bytes": {
          "type": "number"
        }
      },
      "required": [
        "cancelled"
      ],
      "additionalProperties": false
    },
    "n478_object": {
      "anyOf": [
        {
          "type": "null"
        },
        {
          "$ref": "#/$defs/n451_Readonly"
        }
      ]
    },
    "n479_Readonly": {
      "type": "object",
      "properties": {
        "schemaVersion": {
          "const": 1
        },
        "models": {
          "$ref": "#/$defs/n480_ReadonlyArray"
        },
        "defaults": {
          "$ref": "#/$defs/n580_Readonly"
        },
        "retiredModels": {
          "$ref": "#/$defs/n581_ReadonlyArray"
        }
      },
      "required": [
        "schemaVersion",
        "models",
        "defaults",
        "retiredModels"
      ],
      "additionalProperties": false
    },
    "n482_Readonly": {
      "type": "object",
      "properties": {
        "modelConfigId": {
          "type": "string"
        },
        "mediaKind": {
          "const": "text"
        },
        "display": {
          "$ref": "#/$defs/n483_Readonly"
        },
        "capabilities": {
          "$ref": "#/$defs/n484_Readonly"
        },
        "readiness": {
          "$ref": "#/$defs/n500_object"
        },
        "surfaces": {
          "$ref": "#/$defs/n501_Readonly"
        }
      },
      "required": [
        "modelConfigId",
        "mediaKind",
        "display",
        "capabilities",
        "readiness",
        "surfaces"
      ],
      "additionalProperties": false
    },
    "n483_Readonly": {
      "type": "object",
      "properties": {
        "groupLabel": {
          "type": "string"
        },
        "modelLabel": {
          "type": "string"
        }
      },
      "required": [
        "groupLabel",
        "modelLabel"
      ],
      "additionalProperties": false
    },
    "n484_Readonly": {
      "type": "object",
      "properties": {
        "supportsImageInput": {
          "type": "boolean"
        },
        "maxInputChars": {
          "type": "number"
        },
        "inputPolicy": {
          "$ref": "#/$defs/n485_Readonly"
        }
      },
      "required": [
        "supportsImageInput",
        "maxInputChars"
      ],
      "additionalProperties": false
    },
    "n485_Readonly": {
      "type": "object",
      "properties": {
        "version": {
          "const": 1
        },
        "revision": {
          "const": "text-input-policy-2026-10-15"
        },
        "source": {
          "$ref": "#/$defs/n486_object"
        },
        "accountValidation": {
          "const": "unverified"
        },
        "accountRestriction": {
          "const": "existing-active-users-only"
        },
        "regionRestriction": {
          "$ref": "#/$defs/n487_object"
        },
        "parameters": {
          "$ref": "#/$defs/n488_Readonly"
        },
        "acceptedMediaKinds": {
          "$ref": "#/$defs/n490_ReadonlyArray"
        },
        "markdown": {
          "$ref": "#/$defs/n491_Readonly"
        },
        "image": {
          "$ref": "#/$defs/n492_Readonly"
        },
        "video": {
          "$ref": "#/$defs/n495_Readonly"
        },
        "audio": {
          "$ref": "#/$defs/n497_Readonly"
        },
        "videoAudio": {
          "$ref": "#/$defs/n498_Readonly"
        },
        "mixedInputs": {
          "$ref": "#/$defs/n499_Readonly"
        }
      },
      "required": [
        "version",
        "revision",
        "source",
        "accountValidation",
        "acceptedMediaKinds",
        "markdown",
        "image",
        "video",
        "audio",
        "videoAudio",
        "mixedInputs"
      ],
      "additionalProperties": false
    },
    "n486_object": {
      "anyOf": [
        {
          "const": "reviewed-model"
        },
        {
          "const": "catalog-declaration"
        },
        {
          "const": "basic-compatible"
        }
      ]
    },
    "n487_object": {
      "anyOf": [
        {
          "const": "beijing"
        },
        {
          "const": "singapore"
        }
      ]
    },
    "n488_Readonly": {
      "type": "object",
      "properties": {
        "maxOutputTokens": {
          "type": "number"
        },
        "defaultMaxTokens": {
          "type": "number"
        },
        "defaultTemperature": {
          "type": "number"
        },
        "supportsTemperature": {
          "type": "boolean"
        },
        "temperatureMaxExclusive": {
          "type": "number"
        },
        "includesReasoningTokens": {
          "type": "boolean"
        },
        "limitSource": {
          "$ref": "#/$defs/n489_object"
        }
      },
      "required": [
        "maxOutputTokens"
      ],
      "additionalProperties": false
    },
    "n489_object": {
      "anyOf": [
        {
          "const": "model"
        },
        {
          "const": "application"
        },
        {
          "const": "connection"
        },
        {
          "const": "conservative"
        }
      ]
    },
    "n490_ReadonlyArray": {
      "type": "array",
      "items": {
        "$ref": "#/$defs/n105_object"
      }
    },
    "n491_Readonly": {
      "type": "object",
      "properties": {
        "mode": {
          "const": "text-context"
        },
        "maxReferences": {
          "type": "number"
        },
        "maxBytes": {
          "type": "number"
        },
        "maxCharacters": {
          "type": "number"
        }
      },
      "required": [
        "mode",
        "maxReferences",
        "maxBytes",
        "maxCharacters"
      ],
      "additionalProperties": false
    },
    "n492_Readonly": {
      "type": "object",
      "properties": {
        "mode": {
          "$ref": "#/$defs/n493_object"
        },
        "maxReferences": {
          "type": "number"
        },
        "maxBytes": {
          "type": "number"
        },
        "transport": {
          "const": "inline-data-url"
        },
        "representation": {
          "$ref": "#/$defs/n494_object"
        },
        "reasonCode": {
          "const": "text_image_input_not_supported"
        }
      },
      "required": [
        "mode",
        "maxReferences",
        "maxBytes",
        "transport",
        "representation"
      ],
      "additionalProperties": false
    },
    "n493_object": {
      "anyOf": [
        {
          "const": "native"
        },
        {
          "const": "blocked"
        }
      ]
    },
    "n494_object": {
      "anyOf": [
        {
          "const": "image_url"
        },
        {
          "const": "input_image"
        }
      ]
    },
    "n495_Readonly": {
      "type": "object",
      "properties": {
        "mode": {
          "$ref": "#/$defs/n496_object"
        },
        "nativeSupported": {
          "type": "boolean"
        },
        "nativeMaxBytes": {
          "type": "number"
        },
        "maxReferences": {
          "type": "number"
        },
        "maxBytes": {
          "type": "number"
        },
        "maxSampledFrames": {
          "type": "number"
        },
        "maxSampledDurationSeconds": {
          "type": "number"
        },
        "timestamped": {
          "const": true
        },
        "includesAudio": {
          "const": false
        },
        "reasonCode": {
          "const": "text_video_requires_image_input"
        }
      },
      "required": [
        "mode",
        "maxReferences",
        "maxBytes",
        "maxSampledFrames",
        "maxSampledDurationSeconds",
        "timestamped",
        "includesAudio"
      ],
      "additionalProperties": false
    },
    "n496_object": {
      "anyOf": [
        {
          "const": "frame-analysis"
        },
        {
          "const": "blocked"
        }
      ]
    },
    "n497_Readonly": {
      "type": "object",
      "properties": {
        "mode": {
          "$ref": "#/$defs/n273_object"
        },
        "maxBytes": {
          "type": "number"
        },
        "maxReferences": {
          "type": "number"
        },
        "reasonCode": {
          "const": "text_audio_transcription_required"
        },
        "configurationTarget": {
          "const": "providers"
        }
      },
      "required": [
        "mode",
        "reasonCode",
        "configurationTarget"
      ],
      "additionalProperties": false
    },
    "n498_Readonly": {
      "type": "object",
      "properties": {
        "mode": {
          "const": "transcription-required"
        },
        "reasonCode": {
          "const": "text_video_audio_transcription_required"
        },
        "configurationTarget": {
          "const": "providers"
        }
      },
      "required": [
        "mode",
        "reasonCode",
        "configurationTarget"
      ],
      "additionalProperties": false
    },
    "n499_Readonly": {
      "type": "object",
      "properties": {
        "textWithImages": {
          "type": "boolean"
        },
        "textWithVideoFrames": {
          "type": "boolean"
        },
        "maxTotalReferences": {
          "type": "number"
        }
      },
      "required": [
        "textWithImages",
        "textWithVideoFrames",
        "maxTotalReferences"
      ],
      "additionalProperties": false
    },
    "n500_object": {
      "anyOf": [
        {
          "const": "ready"
        },
        {
          "const": "unavailable"
        }
      ]
    },
    "n501_Readonly": {
      "type": "object",
      "properties": {
        "chat": {
          "$ref": "#/$defs/n502_RendererGenerationSurfaceAvailability"
        },
        "canvas": {
          "$ref": "#/$defs/n502_RendererGenerationSurfaceAvailability"
        }
      },
      "required": [
        "chat",
        "canvas"
      ],
      "additionalProperties": false
    },
    "n502_RendererGenerationSurfaceAvailability": {
      "anyOf": [
        {
          "const": "ready"
        },
        {
          "const": "unavailable"
        },
        {
          "const": "not_applicable"
        }
      ]
    },
    "n503_Readonly": {
      "type": "object",
      "properties": {
        "modelConfigId": {
          "type": "string"
        },
        "mediaKind": {
          "const": "image"
        },
        "display": {
          "$ref": "#/$defs/n504_Readonly"
        },
        "capabilities": {
          "$ref": "#/$defs/n505_Readonly"
        },
        "readiness": {
          "$ref": "#/$defs/n500_object"
        },
        "surfaces": {
          "$ref": "#/$defs/n516_Readonly"
        }
      },
      "required": [
        "modelConfigId",
        "mediaKind",
        "display",
        "capabilities",
        "readiness",
        "surfaces"
      ],
      "additionalProperties": false
    },
    "n504_Readonly": {
      "type": "object",
      "properties": {
        "groupLabel": {
          "type": "string"
        },
        "modelLabel": {
          "type": "string"
        }
      },
      "required": [
        "groupLabel",
        "modelLabel"
      ],
      "additionalProperties": false
    },
    "n505_Readonly": {
      "type": "object",
      "properties": {
        "sourceDefinedOutput": {
          "type": "boolean"
        },
        "promptRequirement": {
          "$ref": "#/$defs/n506_object"
        },
        "advancedOptions": {
          "$ref": "#/$defs/n507_Readonly"
        },
        "textToImage": {
          "type": "boolean"
        },
        "referenceImage": {
          "type": "boolean"
        },
        "maskedEdit": {
          "type": "boolean"
        },
        "maxReferenceImages": {
          "type": "number"
        },
        "sizeSelections": {
          "$ref": "#/$defs/n510_ReadonlyArray"
        },
        "supportedSizes": {
          "$ref": "#/$defs/n50_ReadonlyArray"
        },
        "defaultSize2k": {
          "type": "string"
        },
        "defaultSize4k": {
          "type": "string"
        },
        "supportedQualities": {
          "$ref": "#/$defs/n514_ReadonlyArray"
        },
        "supportedFormats": {
          "$ref": "#/$defs/n515_ReadonlyArray"
        },
        "maxOutputCount": {
          "type": "number"
        }
      },
      "required": [
        "textToImage",
        "referenceImage",
        "maskedEdit",
        "maxReferenceImages",
        "supportedSizes",
        "supportedQualities",
        "supportedFormats",
        "maxOutputCount"
      ],
      "additionalProperties": false
    },
    "n506_object": {
      "anyOf": [
        {
          "const": "none"
        },
        {
          "const": "optional"
        }
      ]
    },
    "n507_Readonly": {
      "type": "object",
      "properties": {
        "generation": {
          "$ref": "#/$defs/n508_ReadonlyArray"
        },
        "reference": {
          "$ref": "#/$defs/n508_ReadonlyArray"
        }
      },
      "required": [
        "generation",
        "reference"
      ],
      "additionalProperties": false
    },
    "n509_object": {
      "anyOf": [
        {
          "const": "elements"
        },
        {
          "const": "negativePrompt"
        },
        {
          "const": "promptExtend"
        },
        {
          "const": "seed"
        },
        {
          "const": "watermark"
        },
        {
          "const": "videoInputReceipt"
        },
        {
          "const": "stream"
        },
        {
          "const": "partialImages"
        },
        {
          "const": "expansionUp"
        },
        {
          "const": "expansionDown"
        },
        {
          "const": "expansionLeft"
        },
        {
          "const": "expansionRight"
        },
        {
          "const": "layerDecomposition"
        },
        {
          "const": "layerResolution"
        },
        {
          "const": "boundingBoxes"
        },
        {
          "const": "colorPalette"
        },
        {
          "const": "artStyle"
        },
        {
          "const": "sketchWeight"
        },
        {
          "const": "sketchExtraction"
        },
        {
          "const": "sketchColors"
        },
        {
          "const": "background"
        },
        {
          "const": "inputFidelity"
        },
        {
          "const": "moderation"
        },
        {
          "const": "outputCompression"
        },
        {
          "const": "promptOptimizer"
        },
        {
          "const": "styleType"
        },
        {
          "const": "styleWeight"
        },
        {
          "const": "promptOptimizeMode"
        },
        {
          "const": "promptExtendMode"
        },
        {
          "const": "thinking"
        },
        {
          "const": "thinkingLevel"
        },
        {
          "const": "sequential"
        },
        {
          "const": "imageOperation"
        },
        {
          "const": "sceneReferenceIndex"
        },
        {
          "const": "styleReferenceIndex"
        },
        {
          "const": "imageReference"
        },
        {
          "const": "imageFidelity"
        },
        {
          "const": "humanFidelity"
        },
        {
          "const": "resultType"
        }
      ]
    },
    "n508_ReadonlyArray": {
      "type": "array",
      "items": {
        "$ref": "#/$defs/n509_object"
      }
    },
    "n511_Readonly": {
      "type": "object",
      "properties": {
        "aspectRatio": {
          "$ref": "#/$defs/n512_Image2AspectRatio"
        },
        "resolutionTier": {
          "$ref": "#/$defs/n513_ImageResolutionTier"
        },
        "size": {
          "type": "string"
        },
        "width": {
          "type": "number"
        },
        "height": {
          "type": "number"
        },
        "available": {
          "type": "boolean"
        },
        "experimental": {
          "type": "boolean"
        },
        "atModelLimit": {
          "type": "boolean"
        },
        "reason": {
          "type": "string"
        }
      },
      "required": [
        "aspectRatio",
        "resolutionTier",
        "available",
        "experimental"
      ],
      "additionalProperties": false
    },
    "n512_Image2AspectRatio": {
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
    "n513_ImageResolutionTier": {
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
    "n510_ReadonlyArray": {
      "type": "array",
      "items": {
        "$ref": "#/$defs/n511_Readonly"
      }
    },
    "n514_ReadonlyArray": {
      "type": "array",
      "items": {
        "$ref": "#/$defs/n224_object"
      }
    },
    "n515_ReadonlyArray": {
      "type": "array",
      "items": {
        "$ref": "#/$defs/n225_object"
      }
    },
    "n516_Readonly": {
      "type": "object",
      "properties": {
        "chat": {
          "$ref": "#/$defs/n502_RendererGenerationSurfaceAvailability"
        },
        "canvas": {
          "$ref": "#/$defs/n502_RendererGenerationSurfaceAvailability"
        }
      },
      "required": [
        "chat",
        "canvas"
      ],
      "additionalProperties": false
    },
    "n517_Readonly": {
      "type": "object",
      "properties": {
        "modelConfigId": {
          "type": "string"
        },
        "mediaKind": {
          "const": "video"
        },
        "display": {
          "$ref": "#/$defs/n518_Readonly"
        },
        "capabilities": {
          "$ref": "#/$defs/n519_Readonly"
        },
        "readiness": {
          "$ref": "#/$defs/n500_object"
        },
        "surfaces": {
          "$ref": "#/$defs/n554_Readonly"
        }
      },
      "required": [
        "modelConfigId",
        "mediaKind",
        "display",
        "capabilities",
        "readiness",
        "surfaces"
      ],
      "additionalProperties": false
    },
    "n518_Readonly": {
      "type": "object",
      "properties": {
        "groupLabel": {
          "type": "string"
        },
        "modelLabel": {
          "type": "string"
        }
      },
      "required": [
        "groupLabel",
        "modelLabel"
      ],
      "additionalProperties": false
    },
    "n519_Readonly": {
      "type": "object",
      "properties": {
        "parameterPolicies": {
          "$ref": "#/$defs/n520_Readonly"
        },
        "supportsDraft": {
          "type": "boolean"
        },
        "supportsProviderResources": {
          "type": "boolean"
        },
        "supportsContextInterpretation": {
          "type": "boolean"
        },
        "supportsEditSession": {
          "type": "boolean"
        },
        "preferredInputLibrary": {
          "$ref": "#/$defs/n534_object"
        },
        "operations": {
          "$ref": "#/$defs/n541_Readonly"
        },
        "annotationEditing": {
          "type": "boolean"
        },
        "outputFormats": {
          "$ref": "#/$defs/n543_ReadonlyArray"
        },
        "inputRules": {
          "$ref": "#/$defs/n544_VideoModelInputRules"
        },
        "supportsSeed": {
          "type": "boolean"
        },
        "supportsWatermark": {
          "type": "boolean"
        },
        "supportsCameraFixed": {
          "type": "boolean"
        },
        "supportedResolutions": {
          "$ref": "#/$defs/n550_ReadonlyArray"
        },
        "supportedRatios": {
          "$ref": "#/$defs/n552_ReadonlyArray"
        },
        "durationMin": {
          "type": "number"
        },
        "durationMax": {
          "type": "number"
        },
        "allowSmartDuration": {
          "type": "boolean"
        },
        "supportsAudio": {
          "type": "boolean"
        },
        "supportsWebSearch": {
          "type": "boolean"
        },
        "supportsLastFrame": {
          "type": "boolean"
        },
        "supportsOmniReference": {
          "type": "boolean"
        },
        "supportsFirstFrame": {
          "type": "boolean"
        },
        "supportsFirstLastFrame": {
          "type": "boolean"
        }
      },
      "required": [
        "supportedResolutions",
        "supportedRatios",
        "durationMin",
        "durationMax",
        "allowSmartDuration",
        "supportsAudio",
        "supportsWebSearch",
        "supportsLastFrame",
        "supportsOmniReference",
        "supportsFirstFrame",
        "supportsFirstLastFrame"
      ],
      "additionalProperties": false
    },
    "n520_Readonly": {
      "type": "object",
      "properties": {
        "first_frame": {
          "$ref": "#/$defs/n521_Readonly"
        },
        "last_frame": {
          "$ref": "#/$defs/n521_Readonly"
        },
        "reference": {
          "$ref": "#/$defs/n521_Readonly"
        },
        "avatar": {
          "$ref": "#/$defs/n521_Readonly"
        },
        "text_only": {
          "$ref": "#/$defs/n521_Readonly"
        },
        "first_last_frame": {
          "$ref": "#/$defs/n521_Readonly"
        },
        "edit": {
          "$ref": "#/$defs/n521_Readonly"
        },
        "extend": {
          "$ref": "#/$defs/n521_Readonly"
        },
        "lip_sync": {
          "$ref": "#/$defs/n521_Readonly"
        },
        "motion_control": {
          "$ref": "#/$defs/n521_Readonly"
        }
      },
      "required": [],
      "additionalProperties": false
    },
    "n521_Readonly": {
      "type": "object",
      "properties": {
        "minimaxParameters": {
          "$ref": "#/$defs/n522_ReadonlyArray"
        },
        "videoAgentTemplates": {
          "$ref": "#/$defs/n524_ReadonlyArray"
        },
        "klingParameters": {
          "$ref": "#/$defs/n526_ReadonlyArray"
        },
        "klingAudioModes": {
          "$ref": "#/$defs/n528_ReadonlyArray"
        },
        "klingElementReferenceTypes": {
          "$ref": "#/$defs/n529_ReadonlyArray"
        },
        "promptSource": {
          "$ref": "#/$defs/n531_object"
        },
        "bailianParameters": {
          "$ref": "#/$defs/n532_ReadonlyArray"
        },
        "preferredInputLibrary": {
          "$ref": "#/$defs/n534_object"
        },
        "specializedParameters": {
          "$ref": "#/$defs/n535_ReadonlyArray"
        },
        "durationSource": {
          "$ref": "#/$defs/n537_object"
        },
        "resolutionSource": {
          "$ref": "#/$defs/n538_object"
        },
        "ratioSource": {
          "$ref": "#/$defs/n538_object"
        },
        "durationOptions": {
          "$ref": "#/$defs/n539_ReadonlyArray"
        },
        "resolutionOptions": {
          "$ref": "#/$defs/n540_ReadonlyArray"
        }
      },
      "required": [
        "preferredInputLibrary",
        "specializedParameters",
        "durationSource",
        "resolutionSource",
        "ratioSource"
      ],
      "additionalProperties": false
    },
    "n523_object": {
      "anyOf": [
        {
          "const": "promptExpansionMode"
        },
        {
          "const": "videoAgent"
        }
      ]
    },
    "n522_ReadonlyArray": {
      "type": "array",
      "items": {
        "$ref": "#/$defs/n523_object"
      }
    },
    "n525_Readonly": {
      "type": "object",
      "properties": {
        "id": {
          "type": "string"
        },
        "labelZh": {
          "type": "string"
        },
        "labelEn": {
          "type": "string"
        },
        "requiresImage": {
          "type": "boolean"
        },
        "requiresText": {
          "type": "boolean"
        }
      },
      "required": [
        "id",
        "labelZh",
        "labelEn",
        "requiresImage",
        "requiresText"
      ],
      "additionalProperties": false
    },
    "n524_ReadonlyArray": {
      "type": "array",
      "items": {
        "$ref": "#/$defs/n525_Readonly"
      }
    },
    "n527_object": {
      "anyOf": [
        {
          "const": "audio"
        },
        {
          "const": "multiShot"
        },
        {
          "const": "elements"
        }
      ]
    },
    "n526_ReadonlyArray": {
      "type": "array",
      "items": {
        "$ref": "#/$defs/n527_object"
      }
    },
    "n528_ReadonlyArray": {
      "type": "array",
      "items": {
        "$ref": "#/$defs/n114_object"
      }
    },
    "n530_object": {
      "anyOf": [
        {
          "const": "image_refer"
        },
        {
          "const": "video_refer"
        }
      ]
    },
    "n529_ReadonlyArray": {
      "type": "array",
      "items": {
        "$ref": "#/$defs/n530_object"
      }
    },
    "n531_object": {
      "anyOf": [
        {
          "const": "none"
        },
        {
          "const": "user"
        }
      ]
    },
    "n533_object": {
      "anyOf": [
        {
          "const": "style"
        },
        {
          "const": "negativePrompt"
        },
        {
          "const": "animateAnyone"
        },
        {
          "const": "emojiPreset"
        },
        {
          "const": "emo"
        },
        {
          "const": "livePortrait"
        },
        {
          "const": "promptExtend"
        },
        {
          "const": "shotType"
        },
        {
          "const": "audioSetting"
        },
        {
          "const": "reference"
        },
        {
          "const": "vace"
        },
        {
          "const": "retalk"
        }
      ]
    },
    "n532_ReadonlyArray": {
      "type": "array",
      "items": {
        "$ref": "#/$defs/n533_object"
      }
    },
    "n534_object": {
      "anyOf": [
        {
          "const": "public_url"
        },
        {
          "const": "local"
        }
      ]
    },
    "n536_object": {
      "anyOf": [
        {
          "const": "keepOriginalSound"
        },
        {
          "const": "lipSync"
        },
        {
          "const": "avatarQuality"
        },
        {
          "const": "motionQuality"
        },
        {
          "const": "motionOrientation"
        }
      ]
    },
    "n535_ReadonlyArray": {
      "type": "array",
      "items": {
        "$ref": "#/$defs/n536_object"
      }
    },
    "n537_object": {
      "anyOf": [
        {
          "const": "video"
        },
        {
          "const": "audio"
        },
        {
          "const": "provider"
        },
        {
          "const": "user"
        }
      ]
    },
    "n538_object": {
      "anyOf": [
        {
          "const": "source"
        },
        {
          "const": "user"
        }
      ]
    },
    "n539_ReadonlyArray": {
      "type": "array",
      "items": {
        "type": "number"
      }
    },
    "n540_ReadonlyArray": {
      "type": "array",
      "items": {
        "$ref": "#/$defs/n177_VideoResolution"
      }
    },
    "n541_Readonly": {
      "type": "object",
      "properties": {
        "first_frame": {
          "$ref": "#/$defs/n542_object"
        },
        "last_frame": {
          "$ref": "#/$defs/n542_object"
        },
        "reference": {
          "$ref": "#/$defs/n542_object"
        },
        "avatar": {
          "$ref": "#/$defs/n542_object"
        },
        "text_only": {
          "$ref": "#/$defs/n542_object"
        },
        "first_last_frame": {
          "$ref": "#/$defs/n542_object"
        },
        "edit": {
          "$ref": "#/$defs/n542_object"
        },
        "extend": {
          "$ref": "#/$defs/n542_object"
        },
        "lip_sync": {
          "$ref": "#/$defs/n542_object"
        },
        "motion_control": {
          "$ref": "#/$defs/n542_object"
        }
      },
      "required": [],
      "additionalProperties": false
    },
    "n542_object": {
      "anyOf": [
        {
          "const": "ready"
        },
        {
          "const": "unsupported"
        },
        {
          "const": "unintegrated"
        }
      ]
    },
    "n543_ReadonlyArray": {
      "type": "array",
      "items": {
        "$ref": "#/$defs/n159_object"
      }
    },
    "n544_VideoModelInputRules": {
      "type": "object",
      "properties": {
        "editDurationFollowsSource": {
          "type": "boolean"
        },
        "operationRatioFollowsSource": {
          "$ref": "#/$defs/n545___object"
        },
        "operationDurationPolicy": {
          "$ref": "#/$defs/n546___object"
        },
        "supportsDocumentAttachments": {
          "type": "boolean"
        },
        "supportsWebAttachments": {
          "type": "boolean"
        },
        "inputOutputBudgetSeconds": {
          "type": "number"
        },
        "lipSyncImageMax": {
          "type": "number"
        },
        "promptRequired": {
          "type": "boolean"
        },
        "imageMax": {
          "type": "number"
        },
        "videoMax": {
          "type": "number"
        },
        "audioMax": {
          "type": "number"
        },
        "audioRequiresVisualReference": {
          "type": "boolean"
        },
        "frameRatioAdaptive": {
          "type": "boolean"
        },
        "textRatioAdaptive": {
          "type": "boolean"
        },
        "referenceDurationMax": {
          "type": "number"
        },
        "promptOnly": {
          "type": "boolean"
        }
      },
      "required": [
        "editDurationFollowsSource",
        "operationRatioFollowsSource",
        "operationDurationPolicy",
        "supportsDocumentAttachments",
        "supportsWebAttachments",
        "lipSyncImageMax",
        "promptRequired",
        "imageMax",
        "videoMax",
        "audioMax",
        "audioRequiresVisualReference",
        "frameRatioAdaptive",
        "textRatioAdaptive",
        "referenceDurationMax"
      ],
      "additionalProperties": false
    },
    "n545___object": {
      "type": "object",
      "properties": {
        "edit": {
          "type": "boolean"
        },
        "extend": {
          "type": "boolean"
        }
      },
      "required": [
        "edit",
        "extend"
      ],
      "additionalProperties": false
    },
    "n546___object": {
      "type": "object",
      "properties": {
        "edit": {
          "$ref": "#/$defs/n547___object"
        },
        "extend": {
          "$ref": "#/$defs/n547___object"
        }
      },
      "required": [
        "edit",
        "extend"
      ],
      "additionalProperties": false
    },
    "n547___object": {
      "type": "object",
      "properties": {
        "inputOutputBudgetSeconds": {
          "type": "number"
        },
        "fixedValue": {
          "const": -1
        },
        "min": {
          "$ref": "#/$defs/n548_object"
        },
        "max": {
          "$ref": "#/$defs/n549_object"
        },
        "supportsAuto": {
          "type": "boolean"
        },
        "followsSource": {
          "type": "boolean"
        }
      },
      "required": [
        "min",
        "max",
        "supportsAuto",
        "followsSource"
      ],
      "additionalProperties": false
    },
    "n548_object": {
      "anyOf": [
        {
          "const": 2
        },
        {
          "const": 4
        },
        {
          "const": 5
        }
      ]
    },
    "n549_object": {
      "anyOf": [
        {
          "const": 12
        },
        {
          "const": 15
        },
        {
          "const": 30
        }
      ]
    },
    "n551_object": {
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
    "n550_ReadonlyArray": {
      "type": "array",
      "items": {
        "$ref": "#/$defs/n551_object"
      }
    },
    "n553_object": {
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
    "n552_ReadonlyArray": {
      "type": "array",
      "items": {
        "$ref": "#/$defs/n553_object"
      }
    },
    "n554_Readonly": {
      "type": "object",
      "properties": {
        "chat": {
          "$ref": "#/$defs/n502_RendererGenerationSurfaceAvailability"
        },
        "canvas": {
          "$ref": "#/$defs/n502_RendererGenerationSurfaceAvailability"
        }
      },
      "required": [
        "chat",
        "canvas"
      ],
      "additionalProperties": false
    },
    "n555_Readonly": {
      "type": "object",
      "properties": {
        "modelConfigId": {
          "type": "string"
        },
        "mediaKind": {
          "const": "audio"
        },
        "display": {
          "$ref": "#/$defs/n556_Readonly"
        },
        "capabilities": {
          "$ref": "#/$defs/n557_Readonly"
        },
        "readiness": {
          "$ref": "#/$defs/n500_object"
        },
        "surfaces": {
          "$ref": "#/$defs/n579_Readonly"
        }
      },
      "required": [
        "modelConfigId",
        "mediaKind",
        "display",
        "capabilities",
        "readiness",
        "surfaces"
      ],
      "additionalProperties": false
    },
    "n556_Readonly": {
      "type": "object",
      "properties": {
        "groupLabel": {
          "type": "string"
        },
        "modelLabel": {
          "type": "string"
        }
      },
      "required": [
        "groupLabel",
        "modelLabel"
      ],
      "additionalProperties": false
    },
    "n557_Readonly": {
      "type": "object",
      "properties": {
        "audioIntent": {
          "$ref": "#/$defs/n558_object"
        },
        "promptReferenceMode": {
          "const": "ordered_audio_mentions"
        },
        "referencePolicy": {
          "$ref": "#/$defs/n559_AudioReferencePolicy"
        },
        "musicInputModes": {
          "$ref": "#/$defs/n566_ReadonlyArray"
        },
        "lyricsUsesDescription": {
          "type": "boolean"
        },
        "supportsInstrumental": {
          "type": "boolean"
        },
        "supportsCoverPreprocess": {
          "type": "boolean"
        },
        "supportsVoiceClone": {
          "type": "boolean"
        },
        "supportsVoiceDesign": {
          "type": "boolean"
        },
        "canListVoices": {
          "type": "boolean"
        },
        "parameterSchema": {
          "$ref": "#/$defs/n567_Readonly"
        },
        "maxInputChars": {
          "type": "number"
        }
      },
      "required": [
        "audioIntent",
        "maxInputChars"
      ],
      "additionalProperties": false
    },
    "n558_object": {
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
        }
      ]
    },
    "n559_AudioReferencePolicy": {
      "type": "object",
      "properties": {
        "acceptedMedia": {
          "$ref": "#/$defs/n560_Array"
        },
        "maxByMedia": {
          "$ref": "#/$defs/n562_Partial"
        },
        "maxBytesPerReference": {
          "type": "number"
        },
        "maxAudioDurationSeconds": {
          "type": "number"
        },
        "minAudioDurationSeconds": {
          "type": "number"
        },
        "videoMimeTypes": {
          "$ref": "#/$defs/n50_ReadonlyArray"
        },
        "minVideoDurationSeconds": {
          "type": "number"
        },
        "maxVideoDurationSeconds": {
          "type": "number"
        },
        "imageMimeTypes": {
          "$ref": "#/$defs/n563_Array"
        },
        "audioFormats": {
          "$ref": "#/$defs/n564_Array"
        },
        "allowsMixedMedia": {
          "type": "boolean"
        }
      },
      "required": [
        "acceptedMedia",
        "maxByMedia",
        "allowsMixedMedia"
      ],
      "additionalProperties": false
    },
    "n561_AudioReferenceMedia": {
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
    "n560_Array": {
      "type": "array",
      "items": {
        "$ref": "#/$defs/n561_AudioReferenceMedia"
      }
    },
    "n562_Partial": {
      "type": "object",
      "properties": {
        "video": {
          "type": "number"
        },
        "audio": {
          "type": "number"
        },
        "image": {
          "type": "number"
        }
      },
      "required": [],
      "additionalProperties": false
    },
    "n563_Array": {
      "type": "array",
      "items": {
        "type": "string"
      }
    },
    "n565_AudioFormat": {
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
    "n564_Array": {
      "type": "array",
      "items": {
        "$ref": "#/$defs/n565_AudioFormat"
      }
    },
    "n566_ReadonlyArray": {
      "type": "array",
      "items": {
        "$ref": "#/$defs/n98_object"
      }
    },
    "n567_Readonly": {
      "type": "object",
      "properties": {
        "modelConfigId": {
          "type": "string"
        },
        "schemaId": {
          "type": "string"
        },
        "controls": {
          "$ref": "#/$defs/n568_ReadonlyArray"
        },
        "legacyDisplayBindings": {
          "$ref": "#/$defs/n576_ReadonlyArray"
        }
      },
      "required": [
        "modelConfigId",
        "schemaId",
        "controls",
        "legacyDisplayBindings"
      ],
      "additionalProperties": false
    },
    "n570_Readonly": {
      "type": "object",
      "properties": {
        "key": {
          "type": "string"
        },
        "kind": {
          "const": "select"
        },
        "label": {
          "type": "string"
        },
        "defaultValue": {
          "$ref": "#/$defs/n54_object"
        },
        "options": {
          "$ref": "#/$defs/n571_ReadonlyArray"
        }
      },
      "required": [
        "key",
        "kind",
        "label",
        "defaultValue",
        "options"
      ],
      "additionalProperties": false
    },
    "n572_Readonly": {
      "type": "object",
      "properties": {
        "value": {
          "$ref": "#/$defs/n54_object"
        },
        "label": {
          "type": "string"
        },
        "kind": {
          "$ref": "#/$defs/n573_object"
        }
      },
      "required": [
        "value",
        "label"
      ],
      "additionalProperties": false
    },
    "n573_object": {
      "anyOf": [
        {
          "const": "system"
        },
        {
          "const": "cloned"
        },
        {
          "const": "designed"
        }
      ]
    },
    "n571_ReadonlyArray": {
      "type": "array",
      "items": {
        "$ref": "#/$defs/n572_Readonly"
      }
    },
    "n574_Readonly": {
      "type": "object",
      "properties": {
        "key": {
          "type": "string"
        },
        "kind": {
          "const": "slider"
        },
        "label": {
          "type": "string"
        },
        "defaultValue": {
          "type": "number"
        },
        "min": {
          "type": "number"
        },
        "max": {
          "type": "number"
        },
        "step": {
          "type": "number"
        }
      },
      "required": [
        "key",
        "kind",
        "label",
        "defaultValue",
        "min",
        "max",
        "step"
      ],
      "additionalProperties": false
    },
    "n575_Readonly": {
      "type": "object",
      "properties": {
        "key": {
          "type": "string"
        },
        "kind": {
          "const": "toggle"
        },
        "label": {
          "type": "string"
        },
        "defaultValue": {
          "type": "boolean"
        }
      },
      "required": [
        "key",
        "kind",
        "label",
        "defaultValue"
      ],
      "additionalProperties": false
    },
    "n569_AudioParameterControlProjection": {
      "anyOf": [
        {
          "$ref": "#/$defs/n570_Readonly"
        },
        {
          "$ref": "#/$defs/n574_Readonly"
        },
        {
          "$ref": "#/$defs/n575_Readonly"
        }
      ]
    },
    "n568_ReadonlyArray": {
      "type": "array",
      "items": {
        "$ref": "#/$defs/n569_AudioParameterControlProjection"
      }
    },
    "n577_Readonly": {
      "type": "object",
      "properties": {
        "legacyField": {
          "$ref": "#/$defs/n578_AudioLegacyDisplayField"
        },
        "parameterKey": {
          "type": "string"
        }
      },
      "required": [
        "legacyField",
        "parameterKey"
      ],
      "additionalProperties": false
    },
    "n578_AudioLegacyDisplayField": {
      "anyOf": [
        {
          "const": "voice"
        },
        {
          "const": "responseFormat"
        },
        {
          "const": "speed"
        }
      ]
    },
    "n576_ReadonlyArray": {
      "type": "array",
      "items": {
        "$ref": "#/$defs/n577_Readonly"
      }
    },
    "n579_Readonly": {
      "type": "object",
      "properties": {
        "chat": {
          "$ref": "#/$defs/n502_RendererGenerationSurfaceAvailability"
        },
        "canvas": {
          "$ref": "#/$defs/n502_RendererGenerationSurfaceAvailability"
        }
      },
      "required": [
        "chat",
        "canvas"
      ],
      "additionalProperties": false
    },
    "n481_RendererGenerationRuntimeModelDto": {
      "anyOf": [
        {
          "$ref": "#/$defs/n482_Readonly"
        },
        {
          "$ref": "#/$defs/n503_Readonly"
        },
        {
          "$ref": "#/$defs/n517_Readonly"
        },
        {
          "$ref": "#/$defs/n555_Readonly"
        }
      ]
    },
    "n480_ReadonlyArray": {
      "type": "array",
      "items": {
        "$ref": "#/$defs/n481_RendererGenerationRuntimeModelDto"
      }
    },
    "n580_Readonly": {
      "type": "object",
      "properties": {
        "video": {
          "type": "string"
        },
        "audio": {
          "type": "string"
        },
        "text": {
          "type": "string"
        },
        "image": {
          "type": "string"
        },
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
        }
      },
      "required": [],
      "additionalProperties": false
    },
    "n582_Readonly": {
      "type": "object",
      "properties": {
        "modelConfigId": {
          "type": "string"
        },
        "mediaKind": {
          "$ref": "#/$defs/n583_MediaKind"
        },
        "label": {
          "type": "string"
        },
        "state": {
          "const": "retired"
        }
      },
      "required": [
        "modelConfigId",
        "mediaKind",
        "label",
        "state"
      ],
      "additionalProperties": false
    },
    "n583_MediaKind": {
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
    "n581_ReadonlyArray": {
      "type": "array",
      "items": {
        "$ref": "#/$defs/n582_Readonly"
      }
    },
    "n584_Readonly": {
      "type": "object",
      "properties": {
        "id": {
          "type": "string"
        },
        "deletedAt": {
          "type": "string"
        },
        "name": {
          "type": "string"
        },
        "revision": {
          "type": "number"
        },
        "sequence": {
          "$ref": "#/$defs/n27_Readonly"
        },
        "assets": {
          "$ref": "#/$defs/n585_ReadonlyArray"
        },
        "createdAt": {
          "type": "string"
        },
        "updatedAt": {
          "type": "string"
        },
        "canvas": {
          "$ref": "#/$defs/n588_Readonly"
        },
        "canUndo": {
          "type": "boolean"
        },
        "canRedo": {
          "type": "boolean"
        }
      },
      "required": [
        "id",
        "name",
        "revision",
        "sequence",
        "createdAt",
        "updatedAt",
        "canUndo",
        "canRedo"
      ],
      "additionalProperties": false
    },
    "n586_Readonly": {
      "type": "object",
      "properties": {
        "id": {
          "type": "string"
        },
        "name": {
          "type": "string"
        },
        "kind": {
          "$ref": "#/$defs/n587_EditProjectAssetKind"
        },
        "source": {
          "$ref": "#/$defs/n33_Readonly"
        },
        "hasAudio": {
          "type": "boolean"
        }
      },
      "required": [
        "id",
        "name",
        "kind",
        "source"
      ],
      "additionalProperties": false
    },
    "n587_EditProjectAssetKind": {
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
    "n585_ReadonlyArray": {
      "type": "array",
      "items": {
        "$ref": "#/$defs/n586_Readonly"
      }
    },
    "n588_Readonly": {
      "type": "object",
      "properties": {
        "workflowId": {
          "type": "string"
        },
        "workflowOwnerId": {
          "type": "string"
        },
        "nodeId": {
          "type": "string"
        },
        "legacySequenceRevision": {
          "type": "number"
        }
      },
      "required": [
        "workflowId",
        "workflowOwnerId",
        "nodeId",
        "legacySequenceRevision"
      ],
      "additionalProperties": false
    },
    "n589_Readonly": {
      "type": "object",
      "properties": {
        "project": {
          "$ref": "#/$defs/n584_Readonly"
        },
        "receipt": {
          "$ref": "#/$defs/n590_EditProjectReceipt"
        },
        "duplicate": {
          "type": "boolean"
        }
      },
      "required": [
        "project",
        "receipt",
        "duplicate"
      ],
      "additionalProperties": false
    },
    "n590_EditProjectReceipt": {
      "type": "object",
      "properties": {
        "editProjectId": {
          "type": "string"
        },
        "operationId": {
          "type": "string"
        },
        "resultingRevision": {
          "type": "number"
        }
      },
      "required": [
        "editProjectId",
        "operationId",
        "resultingRevision"
      ],
      "additionalProperties": false
    },
    "n591_object": {
      "anyOf": [
        {
          "type": "null"
        },
        {
          "$ref": "#/$defs/n590_EditProjectReceipt"
        }
      ]
    }
  }
} as const

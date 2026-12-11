// Generated from NativeChatCanvasOutputTypes.ts. Run node scripts/generate-native-output-schemas.mjs.
export const nativeChatCanvasSchemaData = {
  "schemas": {
    "chat_text_draft": {
      "$ref": "#/$defs/n0_Readonly"
    },
    "chat_text_save_draft": {
      "$ref": "#/$defs/n0_Readonly"
    },
    "chat_text_list": {
      "$ref": "#/$defs/n2_Readonly"
    },
    "chat_text_read": {
      "$ref": "#/$defs/n7_object"
    },
    "chat_text_write": {
      "$ref": "#/$defs/n4_Readonly"
    },
    "chat_text_versions": {
      "$ref": "#/$defs/n8_Array"
    },
    "chat_text_restore": {
      "$ref": "#/$defs/n4_Readonly"
    },
    "chat_text_generate": {
      "$ref": "#/$defs/n10_TextGeneration"
    },
    "chat_text_generation_read": {
      "$ref": "#/$defs/n10_TextGeneration"
    },
    "chat_text_generations": {
      "$ref": "#/$defs/n46_Array"
    },
    "chat_text_cancel": {
      "$ref": "#/$defs/n10_TextGeneration"
    },
    "chat_text_recover": {
      "$ref": "#/$defs/n10_TextGeneration"
    },
    "chat_text_to_canvas": {
      "$ref": "#/$defs/n47_object"
    },
    "chat_text_to_library": {
      "$ref": "#/$defs/n339___type"
    },
    "chat_audio_draft": {
      "$ref": "#/$defs/n356_Readonly"
    },
    "chat_audio_save_draft": {
      "$ref": "#/$defs/n356_Readonly"
    },
    "chat_audio_generate": {
      "$ref": "#/$defs/n366_AudioAccepted"
    },
    "chat_audio_list": {
      "$ref": "#/$defs/n367___type"
    },
    "chat_audio_read": {
      "$ref": "#/$defs/n369_AudioMessageView"
    },
    "chat_audio_cancel": {
      "$ref": "#/$defs/n11_NativeRunOutput"
    },
    "chat_audio_recover": {
      "$ref": "#/$defs/n366_AudioAccepted"
    },
    "chat_audio_pin": {
      "$ref": "#/$defs/n373_Readonly"
    },
    "chat_audio_to_library": {
      "$ref": "#/$defs/n376___type"
    },
    "chat_media_draft": {
      "$ref": "#/$defs/n377___type"
    },
    "chat_media_save_draft": {
      "$ref": "#/$defs/n391___type"
    },
    "chat_image_generate": {
      "$ref": "#/$defs/n392_TaskOutput"
    },
    "chat_image_read": {
      "$ref": "#/$defs/n392_TaskOutput"
    },
    "chat_image_cancel": {
      "$ref": "#/$defs/n408_TaskCancel"
    },
    "chat_video_generate": {
      "$ref": "#/$defs/n409_TaskOutput"
    },
    "chat_video_read": {
      "$ref": "#/$defs/n409_TaskOutput"
    },
    "chat_video_cancel": {
      "$ref": "#/$defs/n418_TaskCancel"
    },
    "chat_video_recover": {
      "$ref": "#/$defs/n419_object"
    },
    "chat_result_to_canvas": {
      "$ref": "#/$defs/n422_Readonly"
    },
    "canvas_read": {
      "$ref": "#/$defs/n50_WorkflowOutput"
    },
    "canvas_create_nodes": {
      "$ref": "#/$defs/n423_CanvasResult"
    },
    "canvas_prepare_mask_edit": {
      "$ref": "#/$defs/n423_CanvasResult"
    },
    "canvas_apply": {
      "$ref": "#/$defs/n423_CanvasResult"
    },
    "canvas_undo": {
      "$ref": "#/$defs/n423_CanvasResult"
    },
    "canvas_redo": {
      "$ref": "#/$defs/n423_CanvasResult"
    },
    "canvas_sequence_create": {
      "$ref": "#/$defs/n423_CanvasResult"
    },
    "canvas_sequence_patch": {
      "$ref": "#/$defs/n423_CanvasResult"
    },
    "canvas_render_sequence": {
      "$ref": "#/$defs/n424_NativeCanvasRenderReceipt"
    },
    "canvas_render_sequence_read": {
      "$ref": "#/$defs/n428_object"
    },
    "canvas_run_local_media_recipe": {
      "$ref": "#/$defs/n429_Readonly"
    },
    "canvas_run_local_media_recipe_read": {
      "$ref": "#/$defs/n438_object"
    },
    "canvas_preflight": {
      "$ref": "#/$defs/n439_Readonly"
    },
    "canvas_generate": {
      "$ref": "#/$defs/n11_NativeRunOutput"
    },
    "canvas_bind_asset": {
      "$ref": "#/$defs/n442_NativeCanvasAssetBindingResult"
    },
    "canvas_detach_asset": {
      "$ref": "#/$defs/n447_DetachCanvasAssetResult"
    },
    "generation_read": {
      "$ref": "#/$defs/n11_NativeRunOutput"
    },
    "generation_cancel": {
      "$ref": "#/$defs/n11_NativeRunOutput"
    },
    "project_create_task": {
      "$ref": "#/$defs/n451___type"
    },
    "project_list_tasks": {
      "$ref": "#/$defs/n452_Array"
    },
    "library_search": {
      "$ref": "#/$defs/n458_LibraryPageOutput"
    },
    "library_import": {
      "$ref": "#/$defs/n468_Readonly"
    },
    "library_text": {
      "$ref": "#/$defs/n466_LibraryEntryOutput"
    },
    "library_preview": {
      "$ref": "#/$defs/n474_LibraryPreviewOutput"
    },
    "library_export": {
      "$ref": "#/$defs/n478___type"
    },
    "library_prepare_asset": {
      "$ref": "#/$defs/n479_LibraryAssetOutput"
    },
    "library_mutate": {
      "$ref": "#/$defs/n487_Readonly"
    },
    "library_upload": {
      "$ref": "#/$defs/n468_Readonly"
    },
    "library_imports": {
      "$ref": "#/$defs/n488_Array"
    },
    "library_import_cancel": {
      "$ref": "#/$defs/n468_Readonly"
    },
    "template_search": {
      "$ref": "#/$defs/n489_TemplatePageOutput"
    },
    "template_read": {
      "$ref": "#/$defs/n495_TemplateDetailOutput"
    },
    "template_apply": {
      "$ref": "#/$defs/n530_Readonly"
    },
    "template_save_prepare": {
      "$ref": "#/$defs/n537_TemplateSaveOutput"
    },
    "template_save_commit": {
      "$ref": "#/$defs/n493_TemplateSummaryOutput"
    },
    "project_publish_canvas": {
      "$ref": "#/$defs/n550___type"
    },
    "project_canvas_export_prepare": {
      "$ref": "#/$defs/n551_Readonly"
    },
    "project_canvas_export": {
      "$ref": "#/$defs/n556___type"
    },
    "project_canvas_import_inspect": {
      "$ref": "#/$defs/n557_object"
    },
    "project_canvas_import_read": {
      "$ref": "#/$defs/n530_Readonly"
    },
    "models_available": {
      "$ref": "#/$defs/n558_Readonly"
    }
  },
  "definitions": {
    "n0_Readonly": {
      "type": "object",
      "properties": {
        "workspaceItemId": {
          "type": "string"
        },
        "revision": {
          "type": "number"
        },
        "text": {
          "type": "string"
        },
        "modelConfigId": {
          "$ref": "#/$defs/n1_object"
        },
        "updatedAt": {
          "type": "string"
        }
      },
      "required": [
        "workspaceItemId",
        "revision",
        "text",
        "modelConfigId",
        "updatedAt"
      ],
      "additionalProperties": false
    },
    "n1_object": {
      "anyOf": [
        {
          "type": "null"
        },
        {
          "type": "string"
        }
      ]
    },
    "n2_Readonly": {
      "type": "object",
      "properties": {
        "workspaceItemId": {
          "type": "string"
        },
        "items": {
          "$ref": "#/$defs/n3_ReadonlyArray"
        },
        "total": {
          "type": "number"
        },
        "nextCursor": {
          "type": "string"
        }
      },
      "required": [
        "workspaceItemId",
        "items",
        "total"
      ],
      "additionalProperties": false
    },
    "n4_Readonly": {
      "type": "object",
      "properties": {
        "id": {
          "type": "string"
        },
        "workspaceItemId": {
          "type": "string"
        },
        "revision": {
          "type": "number"
        },
        "role": {
          "$ref": "#/$defs/n5_object"
        },
        "text": {
          "type": "string"
        },
        "createdAt": {
          "type": "string"
        },
        "updatedAt": {
          "type": "string"
        },
        "deletedAt": {
          "type": "string"
        },
        "provenance": {
          "$ref": "#/$defs/n6_Readonly"
        }
      },
      "required": [
        "id",
        "workspaceItemId",
        "revision",
        "role",
        "text",
        "createdAt",
        "updatedAt"
      ],
      "additionalProperties": false
    },
    "n5_object": {
      "anyOf": [
        {
          "const": "user"
        },
        {
          "const": "assistant"
        }
      ]
    },
    "n6_Readonly": {
      "type": "object",
      "properties": {
        "sessionId": {
          "type": "string"
        },
        "workItemId": {
          "type": "string"
        },
        "operationId": {
          "type": "string"
        }
      },
      "required": [
        "sessionId",
        "operationId"
      ],
      "additionalProperties": false
    },
    "n3_ReadonlyArray": {
      "type": "array",
      "items": {
        "$ref": "#/$defs/n4_Readonly"
      }
    },
    "n7_object": {
      "anyOf": [
        {
          "type": "null"
        },
        {
          "$ref": "#/$defs/n4_Readonly"
        }
      ]
    },
    "n9_Readonly": {
      "type": "object",
      "properties": {
        "messageId": {
          "type": "string"
        },
        "revision": {
          "type": "number"
        },
        "text": {
          "type": "string"
        },
        "savedAt": {
          "type": "string"
        }
      },
      "required": [
        "messageId",
        "revision",
        "text",
        "savedAt"
      ],
      "additionalProperties": false
    },
    "n8_Array": {
      "type": "array",
      "items": {
        "$ref": "#/$defs/n9_Readonly"
      }
    },
    "n10_TextGeneration": {
      "type": "object",
      "properties": {
        "workspaceItemId": {
          "type": "string"
        },
        "messageId": {
          "type": "string"
        },
        "run": {
          "$ref": "#/$defs/n11_NativeRunOutput"
        },
        "artifacts": {
          "$ref": "#/$defs/n33_Array"
        },
        "outputs": {
          "$ref": "#/$defs/n43_Array"
        }
      },
      "required": [
        "workspaceItemId",
        "messageId",
        "run",
        "artifacts",
        "outputs"
      ],
      "additionalProperties": false
    },
    "n11_NativeRunOutput": {
      "type": "object",
      "properties": {
        "revision": {
          "type": "number"
        },
        "updatedAt": {
          "type": "string"
        },
        "id": {
          "type": "string"
        },
        "commandId": {
          "type": "string"
        },
        "workflowId": {
          "type": "string"
        },
        "nodeId": {
          "type": "string"
        },
        "mediaKind": {
          "$ref": "#/$defs/n12_MediaKind"
        },
        "owner": {
          "$ref": "#/$defs/n13_GenerationOwner"
        },
        "purpose": {
          "$ref": "#/$defs/n17_GenerationRunPurpose"
        },
        "status": {
          "$ref": "#/$defs/n18_GenerationRunStatus"
        },
        "submissionSequence": {
          "type": "number"
        },
        "retryMode": {
          "$ref": "#/$defs/n19_object"
        },
        "retrySourceRunId": {
          "type": "string"
        },
        "submittedBy": {
          "$ref": "#/$defs/n20_SubmittedBy"
        },
        "expectedNodeRevision": {
          "type": "number"
        },
        "artifactIds": {
          "$ref": "#/$defs/n21_ReadonlyArray"
        },
        "progress": {
          "$ref": "#/$defs/n22_Readonly"
        },
        "execution": {
          "$ref": "#/$defs/n25_Readonly"
        },
        "textAdoption": {
          "$ref": "#/$defs/n26_GenerationTextAdoptionOutcome"
        },
        "cancellationReason": {
          "$ref": "#/$defs/n27_object"
        },
        "interruptionReason": {
          "type": "string"
        },
        "acceptedAt": {
          "type": "string"
        },
        "completedAt": {
          "type": "string"
        },
        "error": {
          "$ref": "#/$defs/n28_Pick"
        },
        "outputSummary": {
          "$ref": "#/$defs/n32___type"
        }
      },
      "required": [
        "revision",
        "updatedAt",
        "id",
        "commandId",
        "workflowId",
        "nodeId",
        "mediaKind",
        "status",
        "submissionSequence",
        "submittedBy",
        "expectedNodeRevision",
        "artifactIds",
        "acceptedAt"
      ],
      "additionalProperties": false
    },
    "n12_MediaKind": {
      "anyOf": [
        {
          "const": "text"
        },
        {
          "const": "audio"
        },
        {
          "const": "image"
        },
        {
          "const": "video"
        }
      ]
    },
    "n14_Readonly": {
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
    "n15_Readonly": {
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
    "n16_Readonly": {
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
    "n13_GenerationOwner": {
      "anyOf": [
        {
          "$ref": "#/$defs/n14_Readonly"
        },
        {
          "$ref": "#/$defs/n15_Readonly"
        },
        {
          "$ref": "#/$defs/n16_Readonly"
        }
      ]
    },
    "n17_GenerationRunPurpose": {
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
    "n18_GenerationRunStatus": {
      "anyOf": [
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
          "const": "running"
        },
        {
          "const": "finalizing"
        },
        {
          "const": "succeeded"
        },
        {
          "const": "failed"
        },
        {
          "const": "cancelled"
        },
        {
          "const": "interrupted"
        }
      ]
    },
    "n19_object": {
      "anyOf": [
        {
          "const": "current_node_configuration"
        },
        {
          "const": "same_snapshot"
        }
      ]
    },
    "n20_SubmittedBy": {
      "anyOf": [
        {
          "const": "user"
        },
        {
          "const": "recovery"
        },
        {
          "const": "retry"
        }
      ]
    },
    "n21_ReadonlyArray": {
      "type": "array",
      "items": {
        "type": "string"
      }
    },
    "n22_Readonly": {
      "type": "object",
      "properties": {
        "percent": {
          "type": "number"
        },
        "source": {
          "$ref": "#/$defs/n23_object"
        },
        "phase": {
          "$ref": "#/$defs/n24_GenerationRunProgressPhase"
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
    "n23_object": {
      "anyOf": [
        {
          "const": "lifecycle"
        },
        {
          "const": "provider"
        }
      ]
    },
    "n24_GenerationRunProgressPhase": {
      "anyOf": [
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
          "const": "running"
        },
        {
          "const": "finalizing"
        },
        {
          "const": "completed"
        }
      ]
    },
    "n25_Readonly": {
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
    "n26_GenerationTextAdoptionOutcome": {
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
    "n27_object": {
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
    "n28_Pick": {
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
          "$ref": "#/$defs/n29_object"
        },
        "providerDiagnosticCategory": {
          "$ref": "#/$defs/n30_object"
        },
        "contractPath": {
          "type": "string"
        },
        "contractExpected": {
          "type": "string"
        },
        "outputSize": {
          "$ref": "#/$defs/n31_Readonly"
        }
      },
      "required": [
        "code",
        "message",
        "retryable"
      ],
      "additionalProperties": false
    },
    "n29_object": {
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
    "n30_object": {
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
    "n31_Readonly": {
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
    "n32___type": {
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
    "n34_NativeArtifactOutput": {
      "type": "object",
      "properties": {
        "id": {
          "type": "string"
        },
        "role": {
          "type": "string"
        },
        "createdAt": {
          "type": "string"
        },
        "workflowId": {
          "type": "string"
        },
        "nodeId": {
          "type": "string"
        },
        "mediaKind": {
          "$ref": "#/$defs/n12_MediaKind"
        },
        "runId": {
          "type": "string"
        },
        "origin": {
          "$ref": "#/$defs/n35_GenerationArtifactOrigin"
        },
        "outputIndex": {
          "type": "number"
        },
        "isPrimary": {
          "type": "boolean"
        },
        "availability": {
          "$ref": "#/$defs/n36_ArtifactAvailability"
        },
        "contentIdentity": {
          "type": "string"
        },
        "legacyProjection": {
          "type": "boolean"
        },
        "locator": {
          "$ref": "#/$defs/n37_ArtifactLocator"
        },
        "metadata": {
          "$ref": "#/$defs/n42___type"
        }
      },
      "required": [
        "id",
        "role",
        "createdAt",
        "workflowId",
        "nodeId",
        "mediaKind",
        "runId",
        "outputIndex",
        "isPrimary",
        "availability",
        "contentIdentity",
        "locator",
        "metadata"
      ],
      "additionalProperties": false
    },
    "n35_GenerationArtifactOrigin": {
      "anyOf": [
        {
          "const": "provider_generation"
        },
        {
          "const": "uploaded_asset"
        },
        {
          "const": "transferred_generation"
        }
      ]
    },
    "n36_ArtifactAvailability": {
      "anyOf": [
        {
          "const": "available"
        },
        {
          "const": "missing"
        },
        {
          "const": "quarantined"
        }
      ]
    },
    "n38_Readonly": {
      "type": "object",
      "properties": {
        "kind": {
          "const": "controlled_local"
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
    "n39_Readonly": {
      "type": "object",
      "properties": {
        "kind": {
          "const": "inline_text"
        },
        "text": {
          "type": "string"
        }
      },
      "required": [
        "kind",
        "text"
      ],
      "additionalProperties": false
    },
    "n40_Readonly": {
      "type": "object",
      "properties": {
        "kind": {
          "const": "provider_asset"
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
    "n41_Readonly": {
      "type": "object",
      "properties": {
        "kind": {
          "const": "remote_reference"
        },
        "url": {
          "type": "string"
        },
        "expiresAt": {
          "type": "string"
        }
      },
      "required": [
        "kind",
        "url"
      ],
      "additionalProperties": false
    },
    "n37_ArtifactLocator": {
      "anyOf": [
        {
          "$ref": "#/$defs/n38_Readonly"
        },
        {
          "$ref": "#/$defs/n39_Readonly"
        },
        {
          "$ref": "#/$defs/n40_Readonly"
        },
        {
          "$ref": "#/$defs/n41_Readonly"
        }
      ]
    },
    "n42___type": {
      "type": "object",
      "properties": {
        "mimeType": {
          "type": "string"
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
        "durationMs": {
          "type": "number"
        },
        "sizeBytes": {
          "type": "number"
        },
        "text": {
          "type": "string"
        },
        "lyrics": {
          "type": "string"
        },
        "title": {
          "type": "string"
        }
      },
      "required": [],
      "additionalProperties": false
    },
    "n33_Array": {
      "type": "array",
      "items": {
        "$ref": "#/$defs/n34_NativeArtifactOutput"
      }
    },
    "n44_Readonly": {
      "type": "object",
      "properties": {
        "runId": {
          "type": "string"
        },
        "artifactId": {
          "type": "string"
        },
        "messageId": {
          "type": "string"
        },
        "text": {
          "type": "string"
        },
        "outcome": {
          "$ref": "#/$defs/n45_object"
        },
        "adoptedRevision": {
          "type": "number"
        }
      },
      "required": [
        "runId",
        "artifactId",
        "messageId",
        "text",
        "outcome"
      ],
      "additionalProperties": false
    },
    "n45_object": {
      "anyOf": [
        {
          "const": "applied"
        },
        {
          "const": "user_edited"
        },
        {
          "const": "target_deleted"
        }
      ]
    },
    "n43_Array": {
      "type": "array",
      "items": {
        "$ref": "#/$defs/n44_Readonly"
      }
    },
    "n46_Array": {
      "type": "array",
      "items": {
        "$ref": "#/$defs/n10_TextGeneration"
      }
    },
    "n47_object": {
      "type": "object",
      "properties": {
        "commandId": {
          "type": "string"
        },
        "graphRevision": {
          "type": "number"
        },
        "changedNodeIds": {
          "$ref": "#/$defs/n21_ReadonlyArray"
        },
        "changedEdgeIds": {
          "$ref": "#/$defs/n21_ReadonlyArray"
        },
        "nodeIdentityAssignments": {
          "$ref": "#/$defs/n48_ReadonlyArray"
        },
        "duplicate": {
          "type": "boolean"
        },
        "workflow": {
          "$ref": "#/$defs/n50_WorkflowOutput"
        },
        "sourceWorkspaceItemId": {
          "type": "string"
        },
        "sourceMessageId": {
          "type": "string"
        },
        "sourceMessageRevision": {
          "type": "number"
        },
        "targetWorkspaceItemId": {
          "type": "string"
        },
        "targetNodeId": {
          "type": "string"
        },
        "targetNodeState": {
          "$ref": "#/$defs/n338_object"
        }
      },
      "required": [
        "commandId",
        "graphRevision",
        "changedNodeIds",
        "changedEdgeIds",
        "nodeIdentityAssignments",
        "duplicate",
        "workflow",
        "sourceWorkspaceItemId",
        "sourceMessageId",
        "sourceMessageRevision",
        "targetWorkspaceItemId",
        "targetNodeId",
        "targetNodeState"
      ],
      "additionalProperties": false
    },
    "n49_Readonly": {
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
    "n48_ReadonlyArray": {
      "type": "array",
      "items": {
        "$ref": "#/$defs/n49_Readonly"
      }
    },
    "n50_WorkflowOutput": {
      "type": "object",
      "properties": {
        "revision": {
          "type": "number"
        },
        "updatedAt": {
          "type": "string"
        },
        "id": {
          "type": "string"
        },
        "createdAt": {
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
        "viewport": {
          "$ref": "#/$defs/n51_WorkflowViewport"
        },
        "nodes": {
          "$ref": "#/$defs/n52_Array"
        },
        "edges": {
          "$ref": "#/$defs/n334_Array"
        },
        "archivedEdges": {
          "$ref": "#/$defs/n334_Array"
        },
        "groups": {
          "$ref": "#/$defs/n335_Array"
        }
      },
      "required": [
        "revision",
        "updatedAt",
        "id",
        "createdAt",
        "projectId",
        "name",
        "version",
        "viewport",
        "nodes",
        "edges"
      ],
      "additionalProperties": false
    },
    "n51_WorkflowViewport": {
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
    "n54_WorkflowLocalMediaRecipeNode": {
      "type": "object",
      "properties": {
        "id": {
          "type": "string"
        },
        "position": {
          "$ref": "#/$defs/n55_WorkflowPosition"
        },
        "groupId": {
          "type": "string"
        },
        "importedSelection": {
          "$ref": "#/$defs/n56_WorkflowImportedSelection"
        },
        "type": {
          "const": "local_media_recipe"
        },
        "data": {
          "$ref": "#/$defs/n58___type"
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
    "n55_WorkflowPosition": {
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
    "n56_WorkflowImportedSelection": {
      "type": "object",
      "properties": {
        "snapshotId": {
          "type": "string"
        },
        "outputId": {
          "type": "string"
        },
        "mode": {
          "$ref": "#/$defs/n57_object"
        }
      },
      "required": [
        "snapshotId",
        "outputId",
        "mode"
      ],
      "additionalProperties": false
    },
    "n57_object": {
      "anyOf": [
        {
          "const": "fallback"
        },
        {
          "const": "pinned"
        }
      ]
    },
    "n58___type": {
      "type": "object",
      "properties": {
        "name": {
          "type": "string"
        },
        "recipe": {
          "$ref": "#/$defs/n59_LocalMediaRecipe"
        }
      },
      "required": [
        "name",
        "recipe"
      ],
      "additionalProperties": false
    },
    "n60_object": {
      "type": "object",
      "properties": {
        "kind": {
          "const": "render_sequence"
        },
        "frameRate": {
          "$ref": "#/$defs/n61___type"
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
    "n61___type": {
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
    "n62___type": {
      "type": "object",
      "properties": {
        "kind": {
          "const": "extract_frame"
        },
        "frame": {
          "$ref": "#/$defs/n63_object"
        }
      },
      "required": [
        "kind",
        "frame"
      ],
      "additionalProperties": false
    },
    "n64___type": {
      "type": "object",
      "properties": {
        "mode": {
          "$ref": "#/$defs/n65_object"
        }
      },
      "required": [
        "mode"
      ],
      "additionalProperties": false
    },
    "n65_object": {
      "anyOf": [
        {
          "const": "first"
        },
        {
          "const": "last"
        }
      ]
    },
    "n66___type": {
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
    "n63_object": {
      "anyOf": [
        {
          "$ref": "#/$defs/n64___type"
        },
        {
          "$ref": "#/$defs/n66___type"
        }
      ]
    },
    "n67___type": {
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
    "n68_object": {
      "type": "object",
      "properties": {
        "kind": {
          "const": "crop_resize"
        },
        "crop": {
          "$ref": "#/$defs/n69_object"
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
    "n69_object": {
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
    "n59_LocalMediaRecipe": {
      "anyOf": [
        {
          "$ref": "#/$defs/n60_object"
        },
        {
          "$ref": "#/$defs/n62___type"
        },
        {
          "$ref": "#/$defs/n67___type"
        },
        {
          "$ref": "#/$defs/n68_object"
        }
      ]
    },
    "n70_WorkflowEditSequenceNode": {
      "type": "object",
      "properties": {
        "id": {
          "type": "string"
        },
        "position": {
          "$ref": "#/$defs/n55_WorkflowPosition"
        },
        "groupId": {
          "type": "string"
        },
        "importedSelection": {
          "$ref": "#/$defs/n56_WorkflowImportedSelection"
        },
        "type": {
          "const": "edit_sequence"
        },
        "data": {
          "$ref": "#/$defs/n71___type"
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
    "n71___type": {
      "type": "object",
      "properties": {
        "name": {
          "type": "string"
        },
        "sequence": {
          "$ref": "#/$defs/n72_Readonly"
        }
      },
      "required": [
        "name",
        "sequence"
      ],
      "additionalProperties": false
    },
    "n72_Readonly": {
      "type": "object",
      "properties": {
        "id": {
          "type": "string"
        },
        "revision": {
          "type": "number"
        },
        "tracks": {
          "$ref": "#/$defs/n73_ReadonlyArray"
        }
      },
      "required": [
        "id",
        "revision",
        "tracks"
      ],
      "additionalProperties": false
    },
    "n74_Readonly": {
      "type": "object",
      "properties": {
        "id": {
          "type": "string"
        },
        "kind": {
          "$ref": "#/$defs/n75_object"
        },
        "clips": {
          "$ref": "#/$defs/n76_ReadonlyArray"
        },
        "cues": {
          "$ref": "#/$defs/n82_ReadonlyArray"
        }
      },
      "required": [
        "id",
        "kind",
        "clips"
      ],
      "additionalProperties": false
    },
    "n75_object": {
      "anyOf": [
        {
          "const": "audio"
        },
        {
          "const": "video"
        },
        {
          "const": "subtitle"
        }
      ]
    },
    "n77_Readonly": {
      "type": "object",
      "properties": {
        "id": {
          "type": "string"
        },
        "source": {
          "$ref": "#/$defs/n78_Readonly"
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
    "n78_Readonly": {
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
          "$ref": "#/$defs/n79_Readonly"
        },
        "archive": {
          "$ref": "#/$defs/n81_Readonly"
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
    "n79_Readonly": {
      "type": "object",
      "properties": {
        "port": {
          "$ref": "#/$defs/n80_EditSequenceOutputPort"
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
    "n80_EditSequenceOutputPort": {
      "anyOf": [
        {
          "const": "silentVideo"
        },
        {
          "const": "separatedAudio"
        }
      ]
    },
    "n81_Readonly": {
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
    "n76_ReadonlyArray": {
      "type": "array",
      "items": {
        "$ref": "#/$defs/n77_Readonly"
      }
    },
    "n83_Readonly": {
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
    "n82_ReadonlyArray": {
      "type": "array",
      "items": {
        "$ref": "#/$defs/n83_Readonly"
      }
    },
    "n73_ReadonlyArray": {
      "type": "array",
      "items": {
        "$ref": "#/$defs/n74_Readonly"
      }
    },
    "n84_WorkflowStoryboardSourceNode": {
      "type": "object",
      "properties": {
        "id": {
          "type": "string"
        },
        "position": {
          "$ref": "#/$defs/n55_WorkflowPosition"
        },
        "groupId": {
          "type": "string"
        },
        "importedSelection": {
          "$ref": "#/$defs/n56_WorkflowImportedSelection"
        },
        "type": {
          "const": "storyboard_source"
        },
        "data": {
          "$ref": "#/$defs/n85___type"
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
    "n85___type": {
      "type": "object",
      "properties": {
        "bookId": {
          "type": "string"
        },
        "name": {
          "type": "string"
        },
        "rowScope": {
          "$ref": "#/$defs/n86_object"
        }
      },
      "required": [
        "bookId",
        "rowScope"
      ],
      "additionalProperties": false
    },
    "n87___type": {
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
    "n88___type": {
      "type": "object",
      "properties": {
        "kind": {
          "const": "selected"
        },
        "rowIds": {
          "$ref": "#/$defs/n21_ReadonlyArray"
        }
      },
      "required": [
        "kind",
        "rowIds"
      ],
      "additionalProperties": false
    },
    "n86_object": {
      "anyOf": [
        {
          "$ref": "#/$defs/n87___type"
        },
        {
          "$ref": "#/$defs/n88___type"
        }
      ]
    },
    "n89_WorkflowCompatibilityNode": {
      "type": "object",
      "properties": {
        "id": {
          "type": "string"
        },
        "position": {
          "$ref": "#/$defs/n55_WorkflowPosition"
        },
        "groupId": {
          "type": "string"
        },
        "importedSelection": {
          "$ref": "#/$defs/n56_WorkflowImportedSelection"
        },
        "type": {
          "const": "compatibility"
        },
        "data": {
          "$ref": "#/$defs/n90___type"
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
    "n90___type": {
      "type": "object",
      "properties": {
        "label": {
          "type": "string"
        },
        "archive": {
          "$ref": "#/$defs/n91___type"
        },
        "reason": {
          "$ref": "#/$defs/n104_object"
        }
      },
      "required": [
        "label",
        "archive",
        "reason"
      ],
      "additionalProperties": false
    },
    "n91___type": {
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
          "$ref": "#/$defs/n92_object"
        },
        "namespace": {
          "type": "string"
        },
        "payload": {
          "$ref": "#/$defs/n93___type"
        },
        "identityMap": {
          "$ref": "#/$defs/n97_Readonly"
        },
        "attachments": {
          "$ref": "#/$defs/n99_ReadonlyArray"
        },
        "files": {
          "$ref": "#/$defs/n102_ReadonlyArray"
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
    "n92_object": {
      "anyOf": [
        {
          "type": "string"
        },
        {
          "type": "number"
        }
      ]
    },
    "n93___type": {
      "type": "object",
      "properties": {},
      "required": [],
      "additionalProperties": {
        "$ref": "#/$defs/n94_WorkflowArchiveJson"
      }
    },
    "n95_Array": {
      "type": "array",
      "items": {
        "$ref": "#/$defs/n94_WorkflowArchiveJson"
      }
    },
    "n96___type": {
      "type": "object",
      "properties": {},
      "required": [],
      "additionalProperties": {
        "$ref": "#/$defs/n94_WorkflowArchiveJson"
      }
    },
    "n94_WorkflowArchiveJson": {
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
          "$ref": "#/$defs/n95_Array"
        },
        {
          "$ref": "#/$defs/n96___type"
        }
      ]
    },
    "n97_Readonly": {
      "type": "object",
      "properties": {},
      "required": [],
      "additionalProperties": {
        "$ref": "#/$defs/n98_Readonly"
      }
    },
    "n98_Readonly": {
      "type": "object",
      "properties": {},
      "required": [],
      "additionalProperties": {
        "type": "string"
      }
    },
    "n100___type": {
      "type": "object",
      "properties": {
        "kind": {
          "$ref": "#/$defs/n101_object"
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
    "n101_object": {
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
    "n99_ReadonlyArray": {
      "type": "array",
      "items": {
        "$ref": "#/$defs/n100___type"
      }
    },
    "n103___type": {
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
    "n102_ReadonlyArray": {
      "type": "array",
      "items": {
        "$ref": "#/$defs/n103___type"
      }
    },
    "n104_object": {
      "anyOf": [
        {
          "const": "unsupported_node"
        },
        {
          "const": "invalid_parameters"
        }
      ]
    },
    "n105_WorkflowImportedResultNode": {
      "type": "object",
      "properties": {
        "id": {
          "type": "string"
        },
        "type": {
          "const": "imported_result"
        },
        "position": {
          "$ref": "#/$defs/n106___type"
        },
        "groupId": {
          "type": "string"
        },
        "data": {
          "$ref": "#/$defs/n107___type"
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
    "n106___type": {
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
    "n107___type": {
      "type": "object",
      "properties": {
        "name": {
          "type": "string"
        },
        "mediaKind": {
          "$ref": "#/$defs/n108_object"
        },
        "reference": {
          "$ref": "#/$defs/n109_Readonly"
        }
      },
      "required": [
        "name",
        "mediaKind",
        "reference"
      ],
      "additionalProperties": false
    },
    "n108_object": {
      "anyOf": [
        {
          "const": "text"
        },
        {
          "const": "audio"
        },
        {
          "const": "image"
        },
        {
          "const": "video"
        }
      ]
    },
    "n109_Readonly": {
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
    "n110_WorkflowImageAssetNode": {
      "type": "object",
      "properties": {
        "id": {
          "type": "string"
        },
        "position": {
          "$ref": "#/$defs/n55_WorkflowPosition"
        },
        "groupId": {
          "type": "string"
        },
        "importedSelection": {
          "$ref": "#/$defs/n56_WorkflowImportedSelection"
        },
        "type": {
          "const": "image_asset"
        },
        "data": {
          "$ref": "#/$defs/n111_WorkflowAssetNodeData"
        },
        "materialOrigin": {
          "$ref": "#/$defs/n114_Readonly"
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
    "n111_WorkflowAssetNodeData": {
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
          "$ref": "#/$defs/n112_AssetStatus"
        },
        "namespace": {
          "$ref": "#/$defs/n113_object"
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
    "n112_AssetStatus": {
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
    "n113_object": {
      "anyOf": [
        {
          "const": "hoodmagic"
        },
        {
          "const": "public"
        }
      ]
    },
    "n114_Readonly": {
      "type": "object",
      "properties": {
        "node": {
          "$ref": "#/$defs/n115_object"
        },
        "incomingEdges": {
          "$ref": "#/$defs/n275_ReadonlyArray"
        }
      },
      "required": [
        "node",
        "incomingEdges"
      ],
      "additionalProperties": false
    },
    "n116_WorkflowAudioGenerationNode": {
      "type": "object",
      "properties": {
        "id": {
          "type": "string"
        },
        "position": {
          "$ref": "#/$defs/n55_WorkflowPosition"
        },
        "groupId": {
          "type": "string"
        },
        "importedSelection": {
          "$ref": "#/$defs/n56_WorkflowImportedSelection"
        },
        "type": {
          "const": "audio_generation"
        },
        "data": {
          "$ref": "#/$defs/n117_object"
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
    "n117_object": {
      "type": "object",
      "properties": {
        "label": {
          "type": "string"
        },
        "labelMode": {
          "$ref": "#/$defs/n118_WorkflowGenerationNodeLabelMode"
        },
        "transferRecipe": {
          "$ref": "#/$defs/n119_Readonly"
        },
        "prompt": {
          "type": "string"
        },
        "audioModeDrafts": {
          "$ref": "#/$defs/n124_Partial"
        },
        "audioIntent": {
          "$ref": "#/$defs/n134_object"
        },
        "audioContent": {
          "$ref": "#/$defs/n135___type"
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
          "$ref": "#/$defs/n126_Readonly"
        },
        "voice": {
          "type": "string"
        },
        "responseFormat": {
          "$ref": "#/$defs/n129_object"
        },
        "speed": {
          "type": "number"
        },
        "audioReferenceAssets": {
          "$ref": "#/$defs/n130_ReadonlyArray"
        },
        "sourceAsset": {
          "$ref": "#/$defs/n138_WorkflowEmbeddedAsset"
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
    "n118_WorkflowGenerationNodeLabelMode": {
      "anyOf": [
        {
          "const": "default"
        },
        {
          "const": "custom"
        }
      ]
    },
    "n119_Readonly": {
      "type": "object",
      "properties": {
        "version": {
          "const": 1
        },
        "source": {
          "const": "chat_result"
        },
        "missingFields": {
          "$ref": "#/$defs/n21_ReadonlyArray"
        },
        "inputs": {
          "$ref": "#/$defs/n120_ReadonlyArray"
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
    "n121_Readonly": {
      "type": "object",
      "properties": {
        "key": {
          "type": "string"
        },
        "mediaKind": {
          "$ref": "#/$defs/n122_object"
        },
        "role": {
          "type": "string"
        },
        "order": {
          "type": "number"
        },
        "state": {
          "$ref": "#/$defs/n123_object"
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
    "n122_object": {
      "anyOf": [
        {
          "const": "audio"
        },
        {
          "const": "image"
        },
        {
          "const": "video"
        },
        {
          "const": "document"
        }
      ]
    },
    "n123_object": {
      "anyOf": [
        {
          "const": "missing"
        },
        {
          "const": "unretained"
        },
        {
          "const": "retained"
        }
      ]
    },
    "n120_ReadonlyArray": {
      "type": "array",
      "items": {
        "$ref": "#/$defs/n121_Readonly"
      }
    },
    "n124_Partial": {
      "type": "object",
      "properties": {
        "speech": {
          "$ref": "#/$defs/n125_Readonly"
        },
        "music": {
          "$ref": "#/$defs/n125_Readonly"
        },
        "video_to_sound": {
          "$ref": "#/$defs/n125_Readonly"
        },
        "text_to_sound": {
          "$ref": "#/$defs/n125_Readonly"
        }
      },
      "required": [],
      "additionalProperties": false
    },
    "n125_Readonly": {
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
          "$ref": "#/$defs/n126_Readonly"
        },
        "voice": {
          "type": "string"
        },
        "responseFormat": {
          "$ref": "#/$defs/n129_object"
        },
        "speed": {
          "type": "number"
        },
        "audioReferenceAssets": {
          "$ref": "#/$defs/n130_ReadonlyArray"
        }
      },
      "required": [
        "prompt",
        "providerId",
        "model"
      ],
      "additionalProperties": false
    },
    "n126_Readonly": {
      "type": "object",
      "properties": {
        "schemaId": {
          "type": "string"
        },
        "values": {
          "$ref": "#/$defs/n127_Readonly"
        }
      },
      "required": [
        "schemaId",
        "values"
      ],
      "additionalProperties": false
    },
    "n127_Readonly": {
      "type": "object",
      "properties": {},
      "required": [],
      "additionalProperties": {
        "$ref": "#/$defs/n128_WorkflowAudioParameterPrimitive"
      }
    },
    "n128_WorkflowAudioParameterPrimitive": {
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
    "n129_object": {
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
    "n131_WorkflowRecipeReferenceAsset": {
      "type": "object",
      "properties": {
        "status": {
          "$ref": "#/$defs/n112_AssetStatus"
        },
        "assetId": {
          "type": "string"
        },
        "name": {
          "type": "string"
        },
        "width": {
          "type": "number"
        },
        "height": {
          "type": "number"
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
        "namespace": {
          "$ref": "#/$defs/n113_object"
        },
        "mediaType": {
          "$ref": "#/$defs/n132_object"
        },
        "role": {
          "$ref": "#/$defs/n133_VideoContentRole"
        },
        "order": {
          "type": "number"
        }
      },
      "required": [
        "status",
        "assetId",
        "name",
        "assetUrl",
        "namespace",
        "mediaType"
      ],
      "additionalProperties": false
    },
    "n132_object": {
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
    "n133_VideoContentRole": {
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
    "n130_ReadonlyArray": {
      "type": "array",
      "items": {
        "$ref": "#/$defs/n131_WorkflowRecipeReferenceAsset"
      }
    },
    "n134_object": {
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
    "n135___type": {
      "type": "object",
      "properties": {
        "lyrics": {
          "type": "string"
        },
        "instrumental": {
          "type": "boolean"
        },
        "musicInputMode": {
          "$ref": "#/$defs/n136_object"
        },
        "modePrompts": {
          "$ref": "#/$defs/n137_Partial"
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
    "n136_object": {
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
    "n137_Partial": {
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
    "n138_WorkflowEmbeddedAsset": {
      "type": "object",
      "properties": {
        "status": {
          "$ref": "#/$defs/n112_AssetStatus"
        },
        "assetId": {
          "type": "string"
        },
        "name": {
          "type": "string"
        },
        "width": {
          "type": "number"
        },
        "height": {
          "type": "number"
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
        "namespace": {
          "$ref": "#/$defs/n113_object"
        }
      },
      "required": [
        "status",
        "assetId",
        "name",
        "assetUrl",
        "namespace"
      ],
      "additionalProperties": false
    },
    "n139_WorkflowVideoGenerationNode": {
      "type": "object",
      "properties": {
        "id": {
          "type": "string"
        },
        "position": {
          "$ref": "#/$defs/n55_WorkflowPosition"
        },
        "groupId": {
          "type": "string"
        },
        "importedSelection": {
          "$ref": "#/$defs/n56_WorkflowImportedSelection"
        },
        "type": {
          "const": "video_generation"
        },
        "data": {
          "$ref": "#/$defs/n140_object"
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
    "n140_object": {
      "type": "object",
      "properties": {
        "label": {
          "type": "string"
        },
        "labelMode": {
          "$ref": "#/$defs/n118_WorkflowGenerationNodeLabelMode"
        },
        "transferRecipe": {
          "$ref": "#/$defs/n119_Readonly"
        },
        "officialRegistrations": {
          "$ref": "#/$defs/n141_ReadonlyArray"
        },
        "minimax": {
          "$ref": "#/$defs/n145_Readonly"
        },
        "kling": {
          "$ref": "#/$defs/n148_Readonly"
        },
        "providerResources": {
          "$ref": "#/$defs/n155_ReadonlyArray"
        },
        "bailian": {
          "$ref": "#/$defs/n157_Readonly"
        },
        "draft": {
          "type": "boolean"
        },
        "avatar": {
          "$ref": "#/$defs/n186_Readonly"
        },
        "lipSync": {
          "$ref": "#/$defs/n187_Readonly"
        },
        "motionControl": {
          "$ref": "#/$defs/n188_Readonly"
        },
        "annotationPrompt": {
          "$ref": "#/$defs/n189_Readonly"
        },
        "annotationDocument": {
          "$ref": "#/$defs/n192_Readonly"
        },
        "attachments": {
          "$ref": "#/$defs/n193_ReadonlyArray"
        },
        "outputFormat": {
          "$ref": "#/$defs/n197_object"
        },
        "primarySource": {
          "$ref": "#/$defs/n198_VideoPrimarySourceIdentity"
        },
        "extendDirection": {
          "$ref": "#/$defs/n202_object"
        },
        "editRange": {
          "$ref": "#/$defs/n203_Readonly"
        },
        "storyboardInput": {
          "$ref": "#/$defs/n204_Readonly"
        },
        "prompt": {
          "type": "string"
        },
        "requiredCapability": {
          "const": "text-to-video"
        },
        "provider": {
          "$ref": "#/$defs/n215_VideoProviderType"
        },
        "model": {
          "type": "string"
        },
        "modelConfigId": {
          "type": "string"
        },
        "resolution": {
          "$ref": "#/$defs/n216_VideoResolution"
        },
        "ratio": {
          "$ref": "#/$defs/n218_VideoRatio"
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
          "$ref": "#/$defs/n217_object"
        },
        "generationMode": {
          "$ref": "#/$defs/n219_VideoGenerationMode"
        },
        "frameInputs": {
          "$ref": "#/$defs/n220_Readonly"
        },
        "primarySourceNodeId": {
          "type": "string"
        },
        "operationReferenceAssets": {
          "$ref": "#/$defs/n130_ReadonlyArray"
        },
        "videoOperationDrafts": {
          "$ref": "#/$defs/n228_Partial"
        },
        "videoOperationSourceDrafts": {
          "$ref": "#/$defs/n230_Record"
        },
        "functionMode": {
          "$ref": "#/$defs/n233_object"
        },
        "sourceAsset": {
          "$ref": "#/$defs/n138_WorkflowEmbeddedAsset"
        },
        "selectedRunId": {
          "type": "string"
        },
        "selection": {
          "$ref": "#/$defs/n234_Readonly"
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
    "n142_Readonly": {
      "type": "object",
      "properties": {
        "kind": {
          "const": "official_registration"
        },
        "registrationId": {
          "type": "string"
        },
        "mediaKind": {
          "$ref": "#/$defs/n143_object"
        },
        "role": {
          "$ref": "#/$defs/n144_object"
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
    "n143_object": {
      "anyOf": [
        {
          "const": "audio"
        },
        {
          "const": "image"
        },
        {
          "const": "video"
        }
      ]
    },
    "n144_object": {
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
    "n141_ReadonlyArray": {
      "type": "array",
      "items": {
        "$ref": "#/$defs/n142_Readonly"
      }
    },
    "n145_Readonly": {
      "type": "object",
      "properties": {
        "promptExpansionMode": {
          "$ref": "#/$defs/n146_object"
        },
        "videoAgent": {
          "$ref": "#/$defs/n147_Readonly"
        }
      },
      "required": [],
      "additionalProperties": false
    },
    "n146_object": {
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
    "n147_Readonly": {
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
    "n148_Readonly": {
      "type": "object",
      "properties": {
        "editSession": {
          "$ref": "#/$defs/n149_Readonly"
        },
        "multiShot": {
          "type": "boolean"
        },
        "audio": {
          "$ref": "#/$defs/n152_object"
        },
        "elements": {
          "$ref": "#/$defs/n153_ReadonlyArray"
        }
      },
      "required": [],
      "additionalProperties": false
    },
    "n149_Readonly": {
      "type": "object",
      "properties": {
        "receiptId": {
          "type": "string"
        },
        "selectionRevision": {
          "type": "number"
        },
        "editMode": {
          "$ref": "#/$defs/n150_object"
        },
        "quality": {
          "$ref": "#/$defs/n151_object"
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
    "n150_object": {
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
    "n151_object": {
      "anyOf": [
        {
          "const": "std"
        },
        {
          "const": "pro"
        }
      ]
    },
    "n152_object": {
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
    "n154_Readonly": {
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
    "n153_ReadonlyArray": {
      "type": "array",
      "items": {
        "$ref": "#/$defs/n154_Readonly"
      }
    },
    "n156_Readonly": {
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
          "$ref": "#/$defs/n143_object"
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
    "n155_ReadonlyArray": {
      "type": "array",
      "items": {
        "$ref": "#/$defs/n156_Readonly"
      }
    },
    "n157_Readonly": {
      "type": "object",
      "properties": {
        "animateAnyone": {
          "$ref": "#/$defs/n158_Readonly"
        },
        "emojiPreset": {
          "type": "string"
        },
        "emo": {
          "$ref": "#/$defs/n160_Readonly"
        },
        "livePortrait": {
          "$ref": "#/$defs/n162_Readonly"
        },
        "promptExtend": {
          "type": "boolean"
        },
        "negativePrompt": {
          "type": "string"
        },
        "shotType": {
          "$ref": "#/$defs/n163_object"
        },
        "audioSetting": {
          "$ref": "#/$defs/n164_object"
        },
        "style": {
          "$ref": "#/$defs/n165_Readonly"
        },
        "reference": {
          "$ref": "#/$defs/n166_Readonly"
        },
        "vace": {
          "$ref": "#/$defs/n170_Readonly"
        },
        "retalk": {
          "$ref": "#/$defs/n185_Readonly"
        }
      },
      "required": [],
      "additionalProperties": false
    },
    "n158_Readonly": {
      "type": "object",
      "properties": {
        "templateReceiptId": {
          "type": "string"
        },
        "useReferenceImageBackground": {
          "type": "boolean"
        },
        "videoRatio": {
          "$ref": "#/$defs/n159_object"
        }
      },
      "required": [
        "templateReceiptId"
      ],
      "additionalProperties": false
    },
    "n159_object": {
      "anyOf": [
        {
          "const": "9:16"
        },
        {
          "const": "3:4"
        }
      ]
    },
    "n160_Readonly": {
      "type": "object",
      "properties": {
        "styleLevel": {
          "$ref": "#/$defs/n161_object"
        }
      },
      "required": [],
      "additionalProperties": false
    },
    "n161_object": {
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
    "n162_Readonly": {
      "type": "object",
      "properties": {
        "template": {
          "$ref": "#/$defs/n161_object"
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
    "n163_object": {
      "anyOf": [
        {
          "const": "single"
        },
        {
          "const": "multi"
        }
      ]
    },
    "n164_object": {
      "anyOf": [
        {
          "const": "origin"
        },
        {
          "const": "auto"
        }
      ]
    },
    "n165_Readonly": {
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
    "n166_Readonly": {
      "type": "object",
      "properties": {
        "firstFrameImageIndex": {
          "type": "number"
        },
        "voices": {
          "$ref": "#/$defs/n167_ReadonlyArray"
        }
      },
      "required": [],
      "additionalProperties": false
    },
    "n168_Readonly": {
      "type": "object",
      "properties": {
        "mediaKind": {
          "$ref": "#/$defs/n169_object"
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
    "n169_object": {
      "anyOf": [
        {
          "const": "image"
        },
        {
          "const": "video"
        }
      ]
    },
    "n167_ReadonlyArray": {
      "type": "array",
      "items": {
        "$ref": "#/$defs/n168_Readonly"
      }
    },
    "n170_Readonly": {
      "type": "object",
      "properties": {
        "function": {
          "$ref": "#/$defs/n171_object"
        },
        "imageRoles": {
          "$ref": "#/$defs/n172_ReadonlyArray"
        },
        "controlCondition": {
          "$ref": "#/$defs/n174_object"
        },
        "strength": {
          "type": "number"
        },
        "mask": {
          "$ref": "#/$defs/n175_Readonly"
        },
        "maskType": {
          "$ref": "#/$defs/n176_object"
        },
        "expandRatio": {
          "type": "number"
        },
        "expandMode": {
          "$ref": "#/$defs/n177_object"
        },
        "outpaint": {
          "$ref": "#/$defs/n178_Readonly"
        },
        "extensionFrames": {
          "$ref": "#/$defs/n179_ReadonlyArray"
        },
        "extensionMedia": {
          "$ref": "#/$defs/n182_ReadonlyArray"
        }
      },
      "required": [
        "function"
      ],
      "additionalProperties": false
    },
    "n171_object": {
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
    "n173_object": {
      "anyOf": [
        {
          "const": "obj"
        },
        {
          "const": "bg"
        }
      ]
    },
    "n172_ReadonlyArray": {
      "type": "array",
      "items": {
        "$ref": "#/$defs/n173_object"
      }
    },
    "n174_object": {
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
    "n175_Readonly": {
      "type": "object",
      "properties": {
        "kind": {
          "$ref": "#/$defs/n169_object"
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
    "n176_object": {
      "anyOf": [
        {
          "const": "tracking"
        },
        {
          "const": "fixed"
        }
      ]
    },
    "n177_object": {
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
    "n178_Readonly": {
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
    "n180_Readonly": {
      "type": "object",
      "properties": {
        "kind": {
          "$ref": "#/$defs/n181_object"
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
    "n181_object": {
      "anyOf": [
        {
          "const": "first_frame"
        },
        {
          "const": "last_frame"
        }
      ]
    },
    "n179_ReadonlyArray": {
      "type": "array",
      "items": {
        "$ref": "#/$defs/n180_Readonly"
      }
    },
    "n183_Readonly": {
      "type": "object",
      "properties": {
        "kind": {
          "$ref": "#/$defs/n184_object"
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
    "n184_object": {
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
    "n182_ReadonlyArray": {
      "type": "array",
      "items": {
        "$ref": "#/$defs/n183_Readonly"
      }
    },
    "n185_Readonly": {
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
    "n186_Readonly": {
      "type": "object",
      "properties": {
        "quality": {
          "$ref": "#/$defs/n151_object"
        }
      },
      "required": [],
      "additionalProperties": false
    },
    "n187_Readonly": {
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
    "n188_Readonly": {
      "type": "object",
      "properties": {
        "orientation": {
          "$ref": "#/$defs/n169_object"
        },
        "keepOriginalSound": {
          "type": "boolean"
        },
        "quality": {
          "$ref": "#/$defs/n151_object"
        }
      },
      "required": [],
      "additionalProperties": false
    },
    "n189_Readonly": {
      "type": "object",
      "properties": {
        "schemaVersion": {
          "const": 1
        },
        "bindings": {
          "$ref": "#/$defs/n190_ReadonlyArray"
        }
      },
      "required": [
        "schemaVersion",
        "bindings"
      ],
      "additionalProperties": false
    },
    "n191_Readonly": {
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
    "n190_ReadonlyArray": {
      "type": "array",
      "items": {
        "$ref": "#/$defs/n191_Readonly"
      }
    },
    "n192_Readonly": {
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
    "n195_Readonly": {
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
    "n196_Readonly": {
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
    "n194_VideoOperationAttachment": {
      "anyOf": [
        {
          "$ref": "#/$defs/n195_Readonly"
        },
        {
          "$ref": "#/$defs/n196_Readonly"
        }
      ]
    },
    "n193_ReadonlyArray": {
      "type": "array",
      "items": {
        "$ref": "#/$defs/n194_VideoOperationAttachment"
      }
    },
    "n197_object": {
      "anyOf": [
        {
          "const": "mp4"
        },
        {
          "const": "mov"
        }
      ]
    },
    "n199_Readonly": {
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
    "n200_Readonly": {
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
    "n201_Readonly": {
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
    "n198_VideoPrimarySourceIdentity": {
      "anyOf": [
        {
          "$ref": "#/$defs/n199_Readonly"
        },
        {
          "$ref": "#/$defs/n200_Readonly"
        },
        {
          "$ref": "#/$defs/n201_Readonly"
        }
      ]
    },
    "n202_object": {
      "anyOf": [
        {
          "const": "forward"
        },
        {
          "const": "backward"
        }
      ]
    },
    "n203_Readonly": {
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
    "n204_Readonly": {
      "type": "object",
      "properties": {
        "overrides": {
          "$ref": "#/$defs/n205_Readonly"
        },
        "bindingPolicyVersion": {
          "const": 1
        },
        "source": {
          "$ref": "#/$defs/n213_Readonly"
        },
        "localDraft": {
          "$ref": "#/$defs/n214_Omit"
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
    "n205_Readonly": {
      "type": "object",
      "properties": {
        "configuration": {
          "$ref": "#/$defs/n206_Readonly"
        },
        "disabledParameters": {
          "$ref": "#/$defs/n208_ReadonlyArray"
        },
        "prompt": {
          "$ref": "#/$defs/n210_Readonly"
        }
      },
      "required": [],
      "additionalProperties": false
    },
    "n206_Readonly": {
      "type": "object",
      "properties": {
        "modelConfigId": {
          "$ref": "#/$defs/n207_object"
        },
        "mode": {
          "$ref": "#/$defs/n207_object"
        },
        "aspectRatio": {
          "$ref": "#/$defs/n207_object"
        },
        "resolution": {
          "$ref": "#/$defs/n207_object"
        },
        "durationSeconds": {
          "$ref": "#/$defs/n207_object"
        },
        "generateAudio": {
          "$ref": "#/$defs/n207_object"
        },
        "seed": {
          "$ref": "#/$defs/n207_object"
        }
      },
      "required": [],
      "additionalProperties": false
    },
    "n207_object": {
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
    "n209_object": {
      "anyOf": [
        {
          "const": "modelConfigId"
        },
        {
          "const": "mode"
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
    "n208_ReadonlyArray": {
      "type": "array",
      "items": {
        "$ref": "#/$defs/n209_object"
      }
    },
    "n210_Readonly": {
      "type": "object",
      "properties": {
        "mode": {
          "$ref": "#/$defs/n211_object"
        },
        "text": {
          "type": "string"
        },
        "contextEdit": {
          "$ref": "#/$defs/n212_Readonly"
        }
      },
      "required": [
        "mode",
        "text"
      ],
      "additionalProperties": false
    },
    "n211_object": {
      "anyOf": [
        {
          "const": "replace"
        },
        {
          "const": "append"
        }
      ]
    },
    "n212_Readonly": {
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
    "n213_Readonly": {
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
    "n214_Omit": {
      "type": "object",
      "properties": {
        "modelConfigId": {
          "type": "string"
        },
        "provider": {
          "$ref": "#/$defs/n215_VideoProviderType"
        },
        "prompt": {
          "type": "string"
        },
        "model": {
          "type": "string"
        },
        "resolution": {
          "$ref": "#/$defs/n216_VideoResolution"
        },
        "generateAudio": {
          "type": "boolean"
        },
        "seed": {
          "$ref": "#/$defs/n217_object"
        },
        "label": {
          "type": "string"
        },
        "labelMode": {
          "$ref": "#/$defs/n118_WorkflowGenerationNodeLabelMode"
        },
        "transferRecipe": {
          "$ref": "#/$defs/n119_Readonly"
        },
        "officialRegistrations": {
          "$ref": "#/$defs/n141_ReadonlyArray"
        },
        "minimax": {
          "$ref": "#/$defs/n145_Readonly"
        },
        "kling": {
          "$ref": "#/$defs/n148_Readonly"
        },
        "providerResources": {
          "$ref": "#/$defs/n155_ReadonlyArray"
        },
        "bailian": {
          "$ref": "#/$defs/n157_Readonly"
        },
        "draft": {
          "type": "boolean"
        },
        "avatar": {
          "$ref": "#/$defs/n186_Readonly"
        },
        "lipSync": {
          "$ref": "#/$defs/n187_Readonly"
        },
        "motionControl": {
          "$ref": "#/$defs/n188_Readonly"
        },
        "annotationPrompt": {
          "$ref": "#/$defs/n189_Readonly"
        },
        "annotationDocument": {
          "$ref": "#/$defs/n192_Readonly"
        },
        "attachments": {
          "$ref": "#/$defs/n193_ReadonlyArray"
        },
        "outputFormat": {
          "$ref": "#/$defs/n197_object"
        },
        "primarySource": {
          "$ref": "#/$defs/n198_VideoPrimarySourceIdentity"
        },
        "extendDirection": {
          "$ref": "#/$defs/n202_object"
        },
        "editRange": {
          "$ref": "#/$defs/n203_Readonly"
        },
        "requiredCapability": {
          "const": "text-to-video"
        },
        "ratio": {
          "$ref": "#/$defs/n218_VideoRatio"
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
          "$ref": "#/$defs/n219_VideoGenerationMode"
        },
        "frameInputs": {
          "$ref": "#/$defs/n220_Readonly"
        },
        "primarySourceNodeId": {
          "type": "string"
        },
        "operationReferenceAssets": {
          "$ref": "#/$defs/n130_ReadonlyArray"
        },
        "videoOperationDrafts": {
          "$ref": "#/$defs/n228_Partial"
        },
        "videoOperationSourceDrafts": {
          "$ref": "#/$defs/n230_Record"
        },
        "functionMode": {
          "$ref": "#/$defs/n233_object"
        },
        "sourceAsset": {
          "$ref": "#/$defs/n138_WorkflowEmbeddedAsset"
        },
        "selectedRunId": {
          "type": "string"
        },
        "selection": {
          "$ref": "#/$defs/n234_Readonly"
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
    "n215_VideoProviderType": {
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
    "n216_VideoResolution": {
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
    "n217_object": {
      "type": "number"
    },
    "n218_VideoRatio": {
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
    "n219_VideoGenerationMode": {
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
    "n220_Readonly": {
      "type": "object",
      "properties": {
        "version": {
          "const": 1
        },
        "slots": {
          "$ref": "#/$defs/n221_ReadonlyArray"
        }
      },
      "required": [
        "version",
        "slots"
      ],
      "additionalProperties": false
    },
    "n222_Readonly": {
      "type": "object",
      "properties": {
        "role": {
          "$ref": "#/$defs/n223_WorkflowFrameRole"
        },
        "edgeId": {
          "type": "string"
        },
        "sourceNodeId": {
          "type": "string"
        },
        "source": {
          "$ref": "#/$defs/n224_WorkflowFrameSource"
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
    "n223_WorkflowFrameRole": {
      "anyOf": [
        {
          "const": "first_frame"
        },
        {
          "const": "last_frame"
        }
      ]
    },
    "n225_Readonly": {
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
    "n226_Readonly": {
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
    "n227_Readonly": {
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
    "n224_WorkflowFrameSource": {
      "anyOf": [
        {
          "$ref": "#/$defs/n225_Readonly"
        },
        {
          "$ref": "#/$defs/n226_Readonly"
        },
        {
          "$ref": "#/$defs/n227_Readonly"
        }
      ]
    },
    "n221_ReadonlyArray": {
      "type": "array",
      "items": {
        "$ref": "#/$defs/n222_Readonly"
      }
    },
    "n228_Partial": {
      "type": "object",
      "properties": {
        "normal": {
          "$ref": "#/$defs/n229_Omit"
        },
        "edit": {
          "$ref": "#/$defs/n229_Omit"
        },
        "extend": {
          "$ref": "#/$defs/n229_Omit"
        }
      },
      "required": [],
      "additionalProperties": false
    },
    "n229_Omit": {
      "type": "object",
      "properties": {
        "modelConfigId": {
          "type": "string"
        },
        "provider": {
          "$ref": "#/$defs/n215_VideoProviderType"
        },
        "prompt": {
          "type": "string"
        },
        "model": {
          "type": "string"
        },
        "resolution": {
          "$ref": "#/$defs/n216_VideoResolution"
        },
        "generateAudio": {
          "type": "boolean"
        },
        "seed": {
          "$ref": "#/$defs/n217_object"
        },
        "storyboardInput": {
          "$ref": "#/$defs/n204_Readonly"
        },
        "label": {
          "type": "string"
        },
        "labelMode": {
          "$ref": "#/$defs/n118_WorkflowGenerationNodeLabelMode"
        },
        "transferRecipe": {
          "$ref": "#/$defs/n119_Readonly"
        },
        "officialRegistrations": {
          "$ref": "#/$defs/n141_ReadonlyArray"
        },
        "minimax": {
          "$ref": "#/$defs/n145_Readonly"
        },
        "kling": {
          "$ref": "#/$defs/n148_Readonly"
        },
        "providerResources": {
          "$ref": "#/$defs/n155_ReadonlyArray"
        },
        "bailian": {
          "$ref": "#/$defs/n157_Readonly"
        },
        "draft": {
          "type": "boolean"
        },
        "avatar": {
          "$ref": "#/$defs/n186_Readonly"
        },
        "lipSync": {
          "$ref": "#/$defs/n187_Readonly"
        },
        "motionControl": {
          "$ref": "#/$defs/n188_Readonly"
        },
        "annotationPrompt": {
          "$ref": "#/$defs/n189_Readonly"
        },
        "annotationDocument": {
          "$ref": "#/$defs/n192_Readonly"
        },
        "attachments": {
          "$ref": "#/$defs/n193_ReadonlyArray"
        },
        "outputFormat": {
          "$ref": "#/$defs/n197_object"
        },
        "primarySource": {
          "$ref": "#/$defs/n198_VideoPrimarySourceIdentity"
        },
        "extendDirection": {
          "$ref": "#/$defs/n202_object"
        },
        "editRange": {
          "$ref": "#/$defs/n203_Readonly"
        },
        "requiredCapability": {
          "const": "text-to-video"
        },
        "ratio": {
          "$ref": "#/$defs/n218_VideoRatio"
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
          "$ref": "#/$defs/n219_VideoGenerationMode"
        },
        "frameInputs": {
          "$ref": "#/$defs/n220_Readonly"
        },
        "primarySourceNodeId": {
          "type": "string"
        },
        "operationReferenceAssets": {
          "$ref": "#/$defs/n130_ReadonlyArray"
        },
        "videoOperationSourceDrafts": {
          "$ref": "#/$defs/n230_Record"
        },
        "functionMode": {
          "$ref": "#/$defs/n233_object"
        },
        "sourceAsset": {
          "$ref": "#/$defs/n138_WorkflowEmbeddedAsset"
        },
        "selectedRunId": {
          "type": "string"
        },
        "selection": {
          "$ref": "#/$defs/n234_Readonly"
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
    "n230_Record": {
      "type": "object",
      "properties": {},
      "required": [],
      "additionalProperties": {
        "$ref": "#/$defs/n231_WorkflowVideoOperationSourcePromptDraft"
      }
    },
    "n231_WorkflowVideoOperationSourcePromptDraft": {
      "type": "object",
      "properties": {
        "annotationPrompt": {
          "$ref": "#/$defs/n189_Readonly"
        },
        "annotationDocument": {
          "$ref": "#/$defs/n192_Readonly"
        },
        "primarySource": {
          "$ref": "#/$defs/n198_VideoPrimarySourceIdentity"
        },
        "editRange": {
          "$ref": "#/$defs/n203_Readonly"
        },
        "generationMode": {
          "$ref": "#/$defs/n232_object"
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
    "n232_object": {
      "anyOf": [
        {
          "const": "edit"
        },
        {
          "const": "extend"
        }
      ]
    },
    "n233_object": {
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
    "n234_Readonly": {
      "type": "object",
      "properties": {
        "policy": {
          "$ref": "#/$defs/n235_object"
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
          "$ref": "#/$defs/n236_object"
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
    "n235_object": {
      "anyOf": [
        {
          "const": "pinned"
        },
        {
          "const": "auto_latest_success"
        }
      ]
    },
    "n236_object": {
      "anyOf": [
        {
          "const": "available"
        },
        {
          "const": "missing"
        },
        {
          "const": "none"
        }
      ]
    },
    "n237_WorkflowImageGenerationNode": {
      "type": "object",
      "properties": {
        "id": {
          "type": "string"
        },
        "position": {
          "$ref": "#/$defs/n55_WorkflowPosition"
        },
        "groupId": {
          "type": "string"
        },
        "importedSelection": {
          "$ref": "#/$defs/n56_WorkflowImportedSelection"
        },
        "type": {
          "const": "image_generation"
        },
        "data": {
          "$ref": "#/$defs/n238_object"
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
    "n239_object": {
      "type": "object",
      "properties": {
        "label": {
          "type": "string"
        },
        "labelMode": {
          "$ref": "#/$defs/n118_WorkflowGenerationNodeLabelMode"
        },
        "transferRecipe": {
          "$ref": "#/$defs/n119_Readonly"
        },
        "advancedOptions": {
          "$ref": "#/$defs/n240_Readonly"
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
          "$ref": "#/$defs/n260_object"
        },
        "resolutionTier": {
          "$ref": "#/$defs/n261_object"
        },
        "size": {
          "type": "string"
        },
        "quality": {
          "$ref": "#/$defs/n262_object"
        },
        "outputFormat": {
          "$ref": "#/$defs/n263_object"
        },
        "count": {
          "type": "number"
        },
        "functionMode": {
          "$ref": "#/$defs/n264_object"
        },
        "invocationInputs": {
          "$ref": "#/$defs/n265_ReadonlyArray"
        },
        "imageReferenceAssets": {
          "$ref": "#/$defs/n130_ReadonlyArray"
        },
        "imageEditorSource": {
          "$ref": "#/$defs/n273_Readonly"
        },
        "editSizeOverride": {
          "type": "string"
        },
        "sourceAsset": {
          "$ref": "#/$defs/n138_WorkflowEmbeddedAsset"
        },
        "selection": {
          "$ref": "#/$defs/n234_Readonly"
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
    "n240_Readonly": {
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
          "$ref": "#/$defs/n241_ReadonlyArray"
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
          "$ref": "#/$defs/n243_object"
        },
        "boundingBoxes": {
          "$ref": "#/$defs/n244_ReadonlyArray"
        },
        "colorPalette": {
          "$ref": "#/$defs/n247_ReadonlyArray"
        },
        "artStyle": {
          "$ref": "#/$defs/n249_object"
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
          "$ref": "#/$defs/n250_object"
        },
        "inputFidelity": {
          "$ref": "#/$defs/n251_object"
        },
        "moderation": {
          "$ref": "#/$defs/n252_object"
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
          "$ref": "#/$defs/n253_object"
        },
        "styleWeight": {
          "type": "number"
        },
        "promptOptimizeMode": {
          "$ref": "#/$defs/n254_object"
        },
        "negativePrompt": {
          "type": "string"
        },
        "promptExtend": {
          "type": "boolean"
        },
        "promptExtendMode": {
          "$ref": "#/$defs/n255_object"
        },
        "thinking": {
          "type": "boolean"
        },
        "thinkingLevel": {
          "$ref": "#/$defs/n256_object"
        },
        "sequential": {
          "type": "boolean"
        },
        "imageOperation": {
          "$ref": "#/$defs/n257_object"
        },
        "sceneReferenceIndex": {
          "type": "number"
        },
        "styleReferenceIndex": {
          "type": "number"
        },
        "imageReference": {
          "$ref": "#/$defs/n258_object"
        },
        "imageFidelity": {
          "type": "number"
        },
        "humanFidelity": {
          "type": "number"
        },
        "resultType": {
          "$ref": "#/$defs/n259_object"
        }
      },
      "required": [],
      "additionalProperties": false
    },
    "n242_Readonly": {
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
    "n241_ReadonlyArray": {
      "type": "array",
      "items": {
        "$ref": "#/$defs/n242_Readonly"
      }
    },
    "n243_object": {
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
    "n246_object": {
      "type": "array",
      "items": {
        "type": "number"
      }
    },
    "n245_ReadonlyArray": {
      "type": "array",
      "items": {
        "$ref": "#/$defs/n246_object"
      }
    },
    "n244_ReadonlyArray": {
      "type": "array",
      "items": {
        "$ref": "#/$defs/n245_ReadonlyArray"
      }
    },
    "n248_Readonly": {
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
    "n247_ReadonlyArray": {
      "type": "array",
      "items": {
        "$ref": "#/$defs/n248_Readonly"
      }
    },
    "n249_object": {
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
    "n250_object": {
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
    "n251_object": {
      "anyOf": [
        {
          "const": "high"
        },
        {
          "const": "low"
        }
      ]
    },
    "n252_object": {
      "anyOf": [
        {
          "const": "auto"
        },
        {
          "const": "low"
        }
      ]
    },
    "n253_object": {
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
    "n254_object": {
      "anyOf": [
        {
          "const": "standard"
        },
        {
          "const": "fast"
        }
      ]
    },
    "n255_object": {
      "anyOf": [
        {
          "const": "direct"
        },
        {
          "const": "agent"
        }
      ]
    },
    "n256_object": {
      "anyOf": [
        {
          "const": "high"
        },
        {
          "const": "minimal"
        }
      ]
    },
    "n257_object": {
      "anyOf": [
        {
          "const": "standard"
        },
        {
          "const": "multi_reference"
        }
      ]
    },
    "n258_object": {
      "anyOf": [
        {
          "const": "subject"
        },
        {
          "const": "face"
        }
      ]
    },
    "n259_object": {
      "anyOf": [
        {
          "const": "single"
        },
        {
          "const": "series"
        }
      ]
    },
    "n260_object": {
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
    "n261_object": {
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
    "n262_object": {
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
    "n263_object": {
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
    "n264_object": {
      "anyOf": [
        {
          "const": "generate"
        },
        {
          "const": "image_editor"
        }
      ]
    },
    "n267_object": {
      "type": "object",
      "properties": {
        "role": {
          "$ref": "#/$defs/n268_object"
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
    "n268_object": {
      "anyOf": [
        {
          "const": "image"
        },
        {
          "const": "mask"
        }
      ]
    },
    "n269_object": {
      "type": "object",
      "properties": {
        "role": {
          "$ref": "#/$defs/n268_object"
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
    "n270_object": {
      "type": "object",
      "properties": {
        "role": {
          "$ref": "#/$defs/n268_object"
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
    "n271_object": {
      "type": "object",
      "properties": {
        "role": {
          "$ref": "#/$defs/n268_object"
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
          "$ref": "#/$defs/n272_object"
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
    "n272_object": {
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
    "n266_WorkflowImageInvocationInput": {
      "anyOf": [
        {
          "$ref": "#/$defs/n267_object"
        },
        {
          "$ref": "#/$defs/n269_object"
        },
        {
          "$ref": "#/$defs/n270_object"
        },
        {
          "$ref": "#/$defs/n271_object"
        }
      ]
    },
    "n265_ReadonlyArray": {
      "type": "array",
      "items": {
        "$ref": "#/$defs/n266_WorkflowImageInvocationInput"
      }
    },
    "n273_Readonly": {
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
    "n274_object": {
      "type": "object",
      "properties": {
        "label": {
          "type": "string"
        },
        "labelMode": {
          "$ref": "#/$defs/n118_WorkflowGenerationNodeLabelMode"
        },
        "transferRecipe": {
          "$ref": "#/$defs/n119_Readonly"
        },
        "advancedOptions": {
          "$ref": "#/$defs/n240_Readonly"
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
          "$ref": "#/$defs/n260_object"
        },
        "resolutionTier": {
          "$ref": "#/$defs/n261_object"
        },
        "size": {
          "type": "string"
        },
        "quality": {
          "$ref": "#/$defs/n262_object"
        },
        "outputFormat": {
          "$ref": "#/$defs/n263_object"
        },
        "count": {
          "type": "number"
        },
        "functionMode": {
          "$ref": "#/$defs/n264_object"
        },
        "invocationInputs": {
          "$ref": "#/$defs/n265_ReadonlyArray"
        },
        "imageReferenceAssets": {
          "$ref": "#/$defs/n130_ReadonlyArray"
        },
        "imageEditorSource": {
          "$ref": "#/$defs/n273_Readonly"
        },
        "editSizeOverride": {
          "type": "string"
        },
        "sourceAsset": {
          "$ref": "#/$defs/n138_WorkflowEmbeddedAsset"
        },
        "selection": {
          "$ref": "#/$defs/n234_Readonly"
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
    "n238_object": {
      "anyOf": [
        {
          "$ref": "#/$defs/n239_object"
        },
        {
          "$ref": "#/$defs/n274_object"
        }
      ]
    },
    "n115_object": {
      "anyOf": [
        {
          "$ref": "#/$defs/n116_WorkflowAudioGenerationNode"
        },
        {
          "$ref": "#/$defs/n139_WorkflowVideoGenerationNode"
        },
        {
          "$ref": "#/$defs/n237_WorkflowImageGenerationNode"
        }
      ]
    },
    "n276_WorkflowEdge": {
      "type": "object",
      "properties": {
        "id": {
          "type": "string"
        },
        "sourceNodeId": {
          "type": "string"
        },
        "sourceHandle": {
          "$ref": "#/$defs/n277_WorkflowSourceHandle"
        },
        "targetNodeId": {
          "type": "string"
        },
        "targetHandle": {
          "$ref": "#/$defs/n278_WorkflowTargetHandle"
        },
        "order": {
          "type": "number"
        },
        "inputRole": {
          "$ref": "#/$defs/n181_object"
        },
        "binding": {
          "$ref": "#/$defs/n279_object"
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
    "n277_WorkflowSourceHandle": {
      "anyOf": [
        {
          "const": "text"
        },
        {
          "const": "audio"
        },
        {
          "const": "image"
        },
        {
          "const": "video"
        },
        {
          "const": "silentVideo"
        },
        {
          "const": "separatedAudio"
        },
        {
          "const": "sequence"
        },
        {
          "type": "string"
        }
      ]
    },
    "n278_WorkflowTargetHandle": {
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
    "n280___type": {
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
    "n281___type": {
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
    "n282___type": {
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
    "n283___type": {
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
    "n284___type": {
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
    "n279_object": {
      "anyOf": [
        {
          "$ref": "#/$defs/n280___type"
        },
        {
          "$ref": "#/$defs/n281___type"
        },
        {
          "$ref": "#/$defs/n282___type"
        },
        {
          "$ref": "#/$defs/n283___type"
        },
        {
          "$ref": "#/$defs/n284___type"
        }
      ]
    },
    "n275_ReadonlyArray": {
      "type": "array",
      "items": {
        "$ref": "#/$defs/n276_WorkflowEdge"
      }
    },
    "n285_WorkflowVideoAssetNode": {
      "type": "object",
      "properties": {
        "id": {
          "type": "string"
        },
        "position": {
          "$ref": "#/$defs/n55_WorkflowPosition"
        },
        "groupId": {
          "type": "string"
        },
        "importedSelection": {
          "$ref": "#/$defs/n56_WorkflowImportedSelection"
        },
        "type": {
          "const": "video_asset"
        },
        "data": {
          "$ref": "#/$defs/n111_WorkflowAssetNodeData"
        },
        "materialOrigin": {
          "$ref": "#/$defs/n114_Readonly"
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
    "n286_WorkflowAudioAssetNode": {
      "type": "object",
      "properties": {
        "id": {
          "type": "string"
        },
        "position": {
          "$ref": "#/$defs/n55_WorkflowPosition"
        },
        "groupId": {
          "type": "string"
        },
        "importedSelection": {
          "$ref": "#/$defs/n56_WorkflowImportedSelection"
        },
        "type": {
          "const": "audio_asset"
        },
        "data": {
          "$ref": "#/$defs/n111_WorkflowAssetNodeData"
        },
        "materialOrigin": {
          "$ref": "#/$defs/n114_Readonly"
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
    "n287_WorkflowPromptNode": {
      "type": "object",
      "properties": {
        "id": {
          "type": "string"
        },
        "position": {
          "$ref": "#/$defs/n55_WorkflowPosition"
        },
        "groupId": {
          "type": "string"
        },
        "importedSelection": {
          "$ref": "#/$defs/n56_WorkflowImportedSelection"
        },
        "type": {
          "const": "prompt"
        },
        "data": {
          "$ref": "#/$defs/n288___type"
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
    "n289_WorkflowTextGenerationNode": {
      "type": "object",
      "properties": {
        "id": {
          "type": "string"
        },
        "position": {
          "$ref": "#/$defs/n290___type"
        },
        "groupId": {
          "type": "string"
        },
        "importedSelection": {
          "$ref": "#/$defs/n56_WorkflowImportedSelection"
        },
        "type": {
          "const": "text_generation"
        },
        "data": {
          "$ref": "#/$defs/n291_object"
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
    "n290___type": {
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
    "n291_object": {
      "type": "object",
      "properties": {
        "label": {
          "type": "string"
        },
        "labelMode": {
          "$ref": "#/$defs/n118_WorkflowGenerationNodeLabelMode"
        },
        "prompt": {
          "type": "string"
        },
        "documentText": {
          "type": "string"
        },
        "documentGuard": {
          "$ref": "#/$defs/n292_Readonly"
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
          "$ref": "#/$defs/n294_ReadonlyArray"
        },
        "videoContextProcessing": {
          "$ref": "#/$defs/n303_Readonly"
        },
        "audioContextProcessing": {
          "$ref": "#/$defs/n306_Readonly"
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
    "n292_Readonly": {
      "type": "object",
      "properties": {
        "instanceId": {
          "type": "string"
        },
        "bodyRevision": {
          "type": "number"
        },
        "appliedGeneration": {
          "$ref": "#/$defs/n293_Readonly"
        }
      },
      "required": [
        "instanceId",
        "bodyRevision"
      ],
      "additionalProperties": false
    },
    "n293_Readonly": {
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
    "n296_Readonly": {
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
          "$ref": "#/$defs/n272_object"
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
    "n297_Readonly": {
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
    "n298_Readonly": {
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
          "$ref": "#/$defs/n299_object"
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
          "$ref": "#/$defs/n300_object"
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
    "n299_object": {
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
    "n300_object": {
      "anyOf": [
        {
          "const": "text-extraction"
        },
        {
          "const": "pdf-pages"
        }
      ]
    },
    "n301_Readonly": {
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
          "$ref": "#/$defs/n302_object"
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
          "$ref": "#/$defs/n303_Readonly"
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
    "n302_object": {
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
    "n303_Readonly": {
      "type": "object",
      "properties": {
        "mode": {
          "$ref": "#/$defs/n304_object"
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
    "n304_object": {
      "anyOf": [
        {
          "const": "native"
        },
        {
          "const": "frame-analysis"
        }
      ]
    },
    "n305_Readonly": {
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
          "$ref": "#/$defs/n306_Readonly"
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
    "n306_Readonly": {
      "type": "object",
      "properties": {
        "mode": {
          "$ref": "#/$defs/n307_object"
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
    "n307_object": {
      "anyOf": [
        {
          "const": "native"
        },
        {
          "const": "transcription-required"
        }
      ]
    },
    "n295_WorkflowTextGenerationAttachment": {
      "anyOf": [
        {
          "$ref": "#/$defs/n296_Readonly"
        },
        {
          "$ref": "#/$defs/n297_Readonly"
        },
        {
          "$ref": "#/$defs/n298_Readonly"
        },
        {
          "$ref": "#/$defs/n301_Readonly"
        },
        {
          "$ref": "#/$defs/n305_Readonly"
        }
      ]
    },
    "n294_ReadonlyArray": {
      "type": "array",
      "items": {
        "$ref": "#/$defs/n295_WorkflowTextGenerationAttachment"
      }
    },
    "n308_WorkflowAudioResultNode": {
      "type": "object",
      "properties": {
        "id": {
          "type": "string"
        },
        "position": {
          "$ref": "#/$defs/n55_WorkflowPosition"
        },
        "groupId": {
          "type": "string"
        },
        "importedSelection": {
          "$ref": "#/$defs/n56_WorkflowImportedSelection"
        },
        "type": {
          "const": "audio_result"
        },
        "data": {
          "$ref": "#/$defs/n309___type"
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
    "n309___type": {
      "type": "object",
      "properties": {
        "name": {
          "type": "string"
        },
        "binding": {
          "$ref": "#/$defs/n310_Readonly"
        }
      },
      "required": [
        "name",
        "binding"
      ],
      "additionalProperties": false
    },
    "n310_Readonly": {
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
    "n311_WorkflowVideoResultNode": {
      "type": "object",
      "properties": {
        "id": {
          "type": "string"
        },
        "position": {
          "$ref": "#/$defs/n55_WorkflowPosition"
        },
        "groupId": {
          "type": "string"
        },
        "importedSelection": {
          "$ref": "#/$defs/n56_WorkflowImportedSelection"
        },
        "type": {
          "const": "video_result"
        },
        "data": {
          "$ref": "#/$defs/n312___type"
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
    "n312___type": {
      "type": "object",
      "properties": {
        "name": {
          "type": "string"
        },
        "source": {
          "$ref": "#/$defs/n313_VideoArtifactSource"
        },
        "snapshot": {
          "$ref": "#/$defs/n316_WorkflowRunOutput"
        }
      },
      "required": [
        "name",
        "source",
        "snapshot"
      ],
      "additionalProperties": false
    },
    "n314___type": {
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
    "n315___type": {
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
    "n313_VideoArtifactSource": {
      "anyOf": [
        {
          "$ref": "#/$defs/n314___type"
        },
        {
          "$ref": "#/$defs/n315___type"
        }
      ]
    },
    "n316_WorkflowRunOutput": {
      "type": "object",
      "properties": {
        "availability": {
          "$ref": "#/$defs/n317_object"
        },
        "videoUrl": {
          "type": "string"
        },
        "lastFrameUrl": {
          "type": "string"
        },
        "usage": {
          "$ref": "#/$defs/n318_VideoTaskUsage"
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
    "n317_object": {
      "anyOf": [
        {
          "const": "available"
        },
        {
          "const": "missing"
        },
        {
          "const": "remote_expired"
        }
      ]
    },
    "n318_VideoTaskUsage": {
      "type": "object",
      "properties": {
        "totalTokens": {
          "type": "number"
        },
        "completionTokens": {
          "type": "number"
        },
        "toolUsage": {
          "$ref": "#/$defs/n319___type"
        }
      },
      "required": [],
      "additionalProperties": false
    },
    "n319___type": {
      "type": "object",
      "properties": {
        "webSearch": {
          "type": "number"
        }
      },
      "required": [],
      "additionalProperties": false
    },
    "n320_WorkflowImageResultNode": {
      "type": "object",
      "properties": {
        "id": {
          "type": "string"
        },
        "position": {
          "$ref": "#/$defs/n55_WorkflowPosition"
        },
        "groupId": {
          "type": "string"
        },
        "importedSelection": {
          "$ref": "#/$defs/n56_WorkflowImportedSelection"
        },
        "type": {
          "const": "image_result"
        },
        "data": {
          "$ref": "#/$defs/n321_object"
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
    "n322___type": {
      "type": "object",
      "properties": {
        "name": {
          "type": "string"
        },
        "binding": {
          "$ref": "#/$defs/n323_Readonly"
        }
      },
      "required": [
        "name",
        "binding"
      ],
      "additionalProperties": false
    },
    "n323_Readonly": {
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
    "n324___type": {
      "type": "object",
      "properties": {
        "name": {
          "type": "string"
        },
        "source": {
          "$ref": "#/$defs/n325_WorkflowImageArtifactSource"
        },
        "snapshot": {
          "$ref": "#/$defs/n328_Readonly"
        }
      },
      "required": [
        "name",
        "source",
        "snapshot"
      ],
      "additionalProperties": false
    },
    "n326_Readonly": {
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
    "n327_Readonly": {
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
    "n325_WorkflowImageArtifactSource": {
      "anyOf": [
        {
          "$ref": "#/$defs/n326_Readonly"
        },
        {
          "$ref": "#/$defs/n327_Readonly"
        }
      ]
    },
    "n328_Readonly": {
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
          "$ref": "#/$defs/n272_object"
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
          "$ref": "#/$defs/n329_object"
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
          "$ref": "#/$defs/n330_ReadonlyArray"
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
    "n329_object": {
      "anyOf": [
        {
          "const": "provider_url"
        },
        {
          "const": "provider_base64"
        }
      ]
    },
    "n331_Readonly": {
      "type": "object",
      "properties": {
        "targetKind": {
          "$ref": "#/$defs/n332_object"
        },
        "status": {
          "$ref": "#/$defs/n333_object"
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
    "n332_object": {
      "anyOf": [
        {
          "const": "public_url"
        },
        {
          "const": "seedance_asset"
        }
      ]
    },
    "n333_object": {
      "anyOf": [
        {
          "const": "failed"
        },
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
        }
      ]
    },
    "n330_ReadonlyArray": {
      "type": "array",
      "items": {
        "$ref": "#/$defs/n331_Readonly"
      }
    },
    "n321_object": {
      "anyOf": [
        {
          "$ref": "#/$defs/n322___type"
        },
        {
          "$ref": "#/$defs/n324___type"
        }
      ]
    },
    "n53_WorkflowNode": {
      "anyOf": [
        {
          "$ref": "#/$defs/n54_WorkflowLocalMediaRecipeNode"
        },
        {
          "$ref": "#/$defs/n70_WorkflowEditSequenceNode"
        },
        {
          "$ref": "#/$defs/n84_WorkflowStoryboardSourceNode"
        },
        {
          "$ref": "#/$defs/n89_WorkflowCompatibilityNode"
        },
        {
          "$ref": "#/$defs/n105_WorkflowImportedResultNode"
        },
        {
          "$ref": "#/$defs/n110_WorkflowImageAssetNode"
        },
        {
          "$ref": "#/$defs/n285_WorkflowVideoAssetNode"
        },
        {
          "$ref": "#/$defs/n286_WorkflowAudioAssetNode"
        },
        {
          "$ref": "#/$defs/n287_WorkflowPromptNode"
        },
        {
          "$ref": "#/$defs/n289_WorkflowTextGenerationNode"
        },
        {
          "$ref": "#/$defs/n116_WorkflowAudioGenerationNode"
        },
        {
          "$ref": "#/$defs/n308_WorkflowAudioResultNode"
        },
        {
          "$ref": "#/$defs/n139_WorkflowVideoGenerationNode"
        },
        {
          "$ref": "#/$defs/n311_WorkflowVideoResultNode"
        },
        {
          "$ref": "#/$defs/n237_WorkflowImageGenerationNode"
        },
        {
          "$ref": "#/$defs/n320_WorkflowImageResultNode"
        }
      ]
    },
    "n52_Array": {
      "type": "array",
      "items": {
        "$ref": "#/$defs/n53_WorkflowNode"
      }
    },
    "n334_Array": {
      "type": "array",
      "items": {
        "$ref": "#/$defs/n276_WorkflowEdge"
      }
    },
    "n336_Readonly": {
      "type": "object",
      "properties": {
        "id": {
          "type": "string"
        },
        "name": {
          "type": "string"
        },
        "color": {
          "$ref": "#/$defs/n337_WorkflowGroupColor"
        }
      },
      "required": [
        "id",
        "name"
      ],
      "additionalProperties": false
    },
    "n337_WorkflowGroupColor": {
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
    "n335_Array": {
      "type": "array",
      "items": {
        "$ref": "#/$defs/n336_Readonly"
      }
    },
    "n338_object": {
      "anyOf": [
        {
          "const": "present"
        },
        {
          "const": "unavailable"
        }
      ]
    },
    "n339___type": {
      "type": "object",
      "properties": {
        "entryId": {
          "type": "string"
        },
        "entry": {
          "$ref": "#/$defs/n340_Readonly"
        },
        "sourceWorkspaceItemId": {
          "type": "string"
        },
        "sourceMessageId": {
          "type": "string"
        },
        "sourceMessageRevision": {
          "type": "number"
        }
      },
      "required": [
        "entryId",
        "entry",
        "sourceWorkspaceItemId",
        "sourceMessageId",
        "sourceMessageRevision"
      ],
      "additionalProperties": false
    },
    "n340_Readonly": {
      "type": "object",
      "properties": {
        "categories": {
          "$ref": "#/$defs/n341_ReadonlyArray"
        },
        "legacyRegistrationUnavailable": {
          "type": "boolean"
        },
        "id": {
          "type": "string"
        },
        "contentKind": {
          "$ref": "#/$defs/n342_object"
        },
        "source": {
          "$ref": "#/$defs/n343_LibrarySourceRef"
        },
        "title": {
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
        "durationMs": {
          "type": "number"
        },
        "previewUrl": {
          "type": "string"
        },
        "thumbnailUrl": {
          "$ref": "#/$defs/n352_object"
        },
        "previewState": {
          "$ref": "#/$defs/n353_LibraryPreviewStatus"
        },
        "originalFileExtension": {
          "$ref": "#/$defs/n352_object"
        },
        "recordedOrigin": {
          "$ref": "#/$defs/n354_object"
        },
        "availability": {
          "$ref": "#/$defs/n355_object"
        }
      },
      "required": [
        "id",
        "contentKind",
        "source",
        "title",
        "revision",
        "createdAt",
        "updatedAt",
        "availability"
      ],
      "additionalProperties": false
    },
    "n341_ReadonlyArray": {
      "type": "array",
      "items": {
        "const": "portrait"
      }
    },
    "n342_object": {
      "anyOf": [
        {
          "const": "text"
        },
        {
          "const": "audio"
        },
        {
          "const": "image"
        },
        {
          "const": "video"
        },
        {
          "const": "file"
        }
      ]
    },
    "n344_Readonly": {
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
    "n345_Readonly": {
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
    "n346_Readonly": {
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
    "n347_Readonly": {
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
    "n348_Readonly": {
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
    "n349_Readonly": {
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
    "n350_Readonly": {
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
    "n351_Readonly": {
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
    "n343_LibrarySourceRef": {
      "anyOf": [
        {
          "$ref": "#/$defs/n344_Readonly"
        },
        {
          "$ref": "#/$defs/n345_Readonly"
        },
        {
          "$ref": "#/$defs/n346_Readonly"
        },
        {
          "$ref": "#/$defs/n347_Readonly"
        },
        {
          "$ref": "#/$defs/n348_Readonly"
        },
        {
          "$ref": "#/$defs/n349_Readonly"
        },
        {
          "$ref": "#/$defs/n350_Readonly"
        },
        {
          "$ref": "#/$defs/n351_Readonly"
        }
      ]
    },
    "n352_object": {
      "type": "string"
    },
    "n353_LibraryPreviewStatus": {
      "anyOf": [
        {
          "const": "failed"
        },
        {
          "const": "missing"
        },
        {
          "const": "ready"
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
          "const": "remote"
        },
        {
          "const": "remote-unavailable"
        }
      ]
    },
    "n354_object": {
      "anyOf": [
        {
          "const": "local"
        },
        {
          "const": "cloud"
        }
      ]
    },
    "n355_object": {
      "anyOf": [
        {
          "const": "available"
        },
        {
          "const": "missing"
        },
        {
          "const": "remote"
        },
        {
          "const": "unknown"
        }
      ]
    },
    "n356_Readonly": {
      "type": "object",
      "properties": {
        "workspaceItemId": {
          "type": "string"
        },
        "revision": {
          "type": "number"
        },
        "updatedAt": {
          "type": "string"
        },
        "draft": {
          "$ref": "#/$defs/n357_Readonly"
        }
      },
      "required": [
        "workspaceItemId",
        "revision",
        "updatedAt",
        "draft"
      ],
      "additionalProperties": false
    },
    "n357_Readonly": {
      "type": "object",
      "properties": {
        "version": {
          "$ref": "#/$defs/n358_object"
        },
        "mode": {
          "$ref": "#/$defs/n359_ChatAudioMode"
        },
        "speech": {
          "$ref": "#/$defs/n360_Readonly"
        },
        "music": {
          "$ref": "#/$defs/n360_Readonly"
        },
        "video_to_sound": {
          "$ref": "#/$defs/n360_Readonly"
        },
        "text_to_sound": {
          "$ref": "#/$defs/n360_Readonly"
        }
      },
      "required": [
        "version",
        "mode",
        "speech",
        "music",
        "video_to_sound",
        "text_to_sound"
      ],
      "additionalProperties": false
    },
    "n358_object": {
      "anyOf": [
        {
          "const": 1
        },
        {
          "const": 2
        }
      ]
    },
    "n359_ChatAudioMode": {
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
    "n360_Readonly": {
      "type": "object",
      "properties": {
        "prompt": {
          "type": "string"
        },
        "modelConfigId": {
          "$ref": "#/$defs/n1_object"
        },
        "parameterState": {
          "$ref": "#/$defs/n361_Readonly"
        },
        "references": {
          "$ref": "#/$defs/n364_ReadonlyArray"
        },
        "lyrics": {
          "type": "string"
        },
        "instrumental": {
          "type": "boolean"
        },
        "musicInputMode": {
          "$ref": "#/$defs/n136_object"
        },
        "speechInstruction": {
          "type": "string"
        }
      },
      "required": [
        "prompt",
        "modelConfigId",
        "references",
        "lyrics",
        "instrumental",
        "musicInputMode",
        "speechInstruction"
      ],
      "additionalProperties": false
    },
    "n361_Readonly": {
      "type": "object",
      "properties": {
        "schemaId": {
          "type": "string"
        },
        "values": {
          "$ref": "#/$defs/n362_Readonly"
        }
      },
      "required": [
        "schemaId",
        "values"
      ],
      "additionalProperties": false
    },
    "n362_Readonly": {
      "type": "object",
      "properties": {},
      "required": [],
      "additionalProperties": {
        "$ref": "#/$defs/n363_object"
      }
    },
    "n363_object": {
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
    "n365_Readonly": {
      "type": "object",
      "properties": {
        "entryId": {
          "type": "string"
        },
        "placementId": {
          "type": "string"
        },
        "expectedRevision": {
          "type": "number"
        }
      },
      "required": [
        "entryId",
        "placementId",
        "expectedRevision"
      ],
      "additionalProperties": false
    },
    "n364_ReadonlyArray": {
      "type": "array",
      "items": {
        "$ref": "#/$defs/n365_Readonly"
      }
    },
    "n366_AudioAccepted": {
      "type": "object",
      "properties": {
        "workspaceItemId": {
          "type": "string"
        },
        "messageId": {
          "type": "string"
        },
        "acceptedDraftRevision": {
          "type": "number"
        },
        "run": {
          "$ref": "#/$defs/n11_NativeRunOutput"
        }
      },
      "required": [
        "workspaceItemId",
        "messageId",
        "acceptedDraftRevision",
        "run"
      ],
      "additionalProperties": false
    },
    "n367___type": {
      "type": "object",
      "properties": {
        "workspaceItemId": {
          "type": "string"
        },
        "items": {
          "$ref": "#/$defs/n368_Array"
        },
        "total": {
          "type": "number"
        },
        "nextCursor": {
          "type": "string"
        }
      },
      "required": [
        "workspaceItemId",
        "items",
        "total"
      ],
      "additionalProperties": false
    },
    "n369_AudioMessageView": {
      "type": "object",
      "properties": {
        "message": {
          "$ref": "#/$defs/n370_Readonly"
        },
        "generation": {
          "$ref": "#/$defs/n371___type"
        },
        "nextAttemptCursor": {
          "type": "string"
        }
      },
      "required": [
        "message",
        "generation"
      ],
      "additionalProperties": false
    },
    "n370_Readonly": {
      "type": "object",
      "properties": {
        "id": {
          "type": "string"
        },
        "workspaceItemId": {
          "type": "string"
        },
        "executionScopeId": {
          "type": "string"
        },
        "firstRunId": {
          "type": "string"
        },
        "revision": {
          "type": "number"
        },
        "mode": {
          "$ref": "#/$defs/n359_ChatAudioMode"
        },
        "prompt": {
          "type": "string"
        },
        "lyrics": {
          "type": "string"
        },
        "createdAt": {
          "type": "string"
        },
        "updatedAt": {
          "type": "string"
        },
        "deletedAt": {
          "type": "string"
        },
        "attemptCount": {
          "type": "number"
        },
        "latestRunId": {
          "type": "string"
        }
      },
      "required": [
        "id",
        "workspaceItemId",
        "executionScopeId",
        "firstRunId",
        "revision",
        "mode",
        "prompt",
        "lyrics",
        "createdAt",
        "updatedAt",
        "attemptCount",
        "latestRunId"
      ],
      "additionalProperties": false
    },
    "n371___type": {
      "type": "object",
      "properties": {
        "runtimeV2Enabled": {
          "type": "boolean"
        },
        "runs": {
          "$ref": "#/$defs/n372_Array"
        },
        "artifacts": {
          "$ref": "#/$defs/n33_Array"
        },
        "selection": {
          "$ref": "#/$defs/n373_Readonly"
        },
        "activeArtifact": {
          "$ref": "#/$defs/n34_NativeArtifactOutput"
        },
        "stale": {
          "type": "boolean"
        }
      },
      "required": [
        "runtimeV2Enabled",
        "runs",
        "artifacts"
      ],
      "additionalProperties": false
    },
    "n372_Array": {
      "type": "array",
      "items": {
        "$ref": "#/$defs/n11_NativeRunOutput"
      }
    },
    "n373_Readonly": {
      "type": "object",
      "properties": {
        "id": {
          "type": "string"
        },
        "workflowId": {
          "type": "string"
        },
        "nodeId": {
          "type": "string"
        },
        "policy": {
          "$ref": "#/$defs/n374_GenerationSelectionPolicy"
        },
        "availability": {
          "$ref": "#/$defs/n375_GenerationSelectionAvailability"
        },
        "revision": {
          "type": "number"
        },
        "hasNewerVersion": {
          "type": "boolean"
        },
        "runId": {
          "type": "string"
        },
        "artifactId": {
          "type": "string"
        },
        "submissionSequence": {
          "type": "number"
        },
        "acceptedAt": {
          "type": "string"
        },
        "updatedAt": {
          "type": "string"
        }
      },
      "required": [
        "id",
        "workflowId",
        "nodeId",
        "policy",
        "availability",
        "revision",
        "hasNewerVersion",
        "updatedAt"
      ],
      "additionalProperties": false
    },
    "n374_GenerationSelectionPolicy": {
      "anyOf": [
        {
          "const": "pinned"
        },
        {
          "const": "auto_latest_success"
        }
      ]
    },
    "n375_GenerationSelectionAvailability": {
      "anyOf": [
        {
          "const": "available"
        },
        {
          "const": "missing"
        },
        {
          "const": "none"
        }
      ]
    },
    "n368_Array": {
      "type": "array",
      "items": {
        "$ref": "#/$defs/n369_AudioMessageView"
      }
    },
    "n376___type": {
      "type": "object",
      "properties": {
        "entryId": {
          "type": "string"
        }
      },
      "required": [
        "entryId"
      ],
      "additionalProperties": false
    },
    "n377___type": {
      "type": "object",
      "properties": {
        "workspaceItemId": {
          "type": "string"
        },
        "revision": {
          "type": "number"
        },
        "draft": {
          "$ref": "#/$defs/n378_object"
        }
      },
      "required": [
        "workspaceItemId",
        "revision",
        "draft"
      ],
      "additionalProperties": false
    },
    "n379_ChatVideoDraft": {
      "type": "object",
      "properties": {
        "officialRegistrations": {
          "$ref": "#/$defs/n141_ReadonlyArray"
        },
        "minimax": {
          "$ref": "#/$defs/n145_Readonly"
        },
        "kling": {
          "$ref": "#/$defs/n148_Readonly"
        },
        "providerResources": {
          "$ref": "#/$defs/n155_ReadonlyArray"
        },
        "bailian": {
          "$ref": "#/$defs/n157_Readonly"
        },
        "draft": {
          "type": "boolean"
        },
        "avatar": {
          "$ref": "#/$defs/n186_Readonly"
        },
        "lipSync": {
          "$ref": "#/$defs/n187_Readonly"
        },
        "motionControl": {
          "$ref": "#/$defs/n188_Readonly"
        },
        "annotationPrompt": {
          "$ref": "#/$defs/n189_Readonly"
        },
        "annotationDocument": {
          "$ref": "#/$defs/n192_Readonly"
        },
        "attachments": {
          "$ref": "#/$defs/n193_ReadonlyArray"
        },
        "outputFormat": {
          "$ref": "#/$defs/n197_object"
        },
        "primarySource": {
          "$ref": "#/$defs/n198_VideoPrimarySourceIdentity"
        },
        "extendDirection": {
          "$ref": "#/$defs/n202_object"
        },
        "editRange": {
          "$ref": "#/$defs/n203_Readonly"
        },
        "composer": {
          "$ref": "#/$defs/n380_ChatComposerDraft"
        },
        "videoGenerationMode": {
          "$ref": "#/$defs/n219_VideoGenerationMode"
        },
        "modelConfigId": {
          "type": "string"
        },
        "resolution": {
          "$ref": "#/$defs/n216_VideoResolution"
        },
        "ratio": {
          "$ref": "#/$defs/n218_VideoRatio"
        },
        "duration": {
          "type": "number"
        },
        "generateAudio": {
          "type": "boolean"
        },
        "useWebSearch": {
          "type": "boolean"
        },
        "returnLastFrame": {
          "type": "boolean"
        },
        "watermark": {
          "type": "boolean"
        },
        "seed": {
          "type": "string"
        }
      },
      "required": [
        "videoGenerationMode",
        "modelConfigId",
        "resolution",
        "ratio",
        "duration",
        "generateAudio",
        "useWebSearch",
        "returnLastFrame",
        "watermark",
        "seed"
      ],
      "additionalProperties": false
    },
    "n380_ChatComposerDraft": {
      "type": "object",
      "properties": {
        "videoPrompt": {
          "type": "string"
        },
        "videoReferences": {
          "$ref": "#/$defs/n381_Array"
        },
        "imagePrompt": {
          "type": "string"
        },
        "image": {
          "$ref": "#/$defs/n383___type"
        }
      },
      "required": [
        "videoPrompt",
        "videoReferences",
        "imagePrompt",
        "image"
      ],
      "additionalProperties": false
    },
    "n382___type": {
      "type": "object",
      "properties": {
        "assetId": {
          "type": "string"
        },
        "selectionId": {
          "type": "string"
        },
        "role": {
          "$ref": "#/$defs/n133_VideoContentRole"
        }
      },
      "required": [
        "assetId",
        "role"
      ],
      "additionalProperties": false
    },
    "n381_Array": {
      "type": "array",
      "items": {
        "$ref": "#/$defs/n382___type"
      }
    },
    "n383___type": {
      "type": "object",
      "properties": {
        "advancedOptions": {
          "$ref": "#/$defs/n384_Readonly"
        },
        "modelConfigId": {
          "type": "string"
        },
        "providerProfileId": {
          "type": "string"
        },
        "size": {
          "type": "string"
        },
        "aspectRatio": {
          "$ref": "#/$defs/n260_object"
        },
        "resolutionTier": {
          "$ref": "#/$defs/n261_object"
        },
        "explicitPixels": {
          "type": "boolean"
        },
        "quality": {
          "$ref": "#/$defs/n262_object"
        },
        "outputFormat": {
          "$ref": "#/$defs/n263_object"
        },
        "count": {
          "type": "number"
        },
        "references": {
          "$ref": "#/$defs/n389_Array"
        }
      },
      "required": [
        "modelConfigId",
        "providerProfileId",
        "size",
        "aspectRatio",
        "resolutionTier",
        "explicitPixels",
        "quality",
        "outputFormat",
        "count",
        "references"
      ],
      "additionalProperties": false
    },
    "n384_Readonly": {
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
          "$ref": "#/$defs/n385_ReadonlyArray"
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
          "$ref": "#/$defs/n243_object"
        },
        "boundingBoxes": {
          "$ref": "#/$defs/n244_ReadonlyArray"
        },
        "colorPalette": {
          "$ref": "#/$defs/n387_ReadonlyArray"
        },
        "artStyle": {
          "$ref": "#/$defs/n249_object"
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
          "$ref": "#/$defs/n250_object"
        },
        "inputFidelity": {
          "$ref": "#/$defs/n251_object"
        },
        "moderation": {
          "$ref": "#/$defs/n252_object"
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
          "$ref": "#/$defs/n253_object"
        },
        "styleWeight": {
          "type": "number"
        },
        "promptOptimizeMode": {
          "$ref": "#/$defs/n254_object"
        },
        "negativePrompt": {
          "type": "string"
        },
        "promptExtend": {
          "type": "boolean"
        },
        "promptExtendMode": {
          "$ref": "#/$defs/n255_object"
        },
        "thinking": {
          "type": "boolean"
        },
        "thinkingLevel": {
          "$ref": "#/$defs/n256_object"
        },
        "sequential": {
          "type": "boolean"
        },
        "imageOperation": {
          "$ref": "#/$defs/n257_object"
        },
        "sceneReferenceIndex": {
          "type": "number"
        },
        "styleReferenceIndex": {
          "type": "number"
        },
        "imageReference": {
          "$ref": "#/$defs/n258_object"
        },
        "imageFidelity": {
          "type": "number"
        },
        "humanFidelity": {
          "type": "number"
        },
        "resultType": {
          "$ref": "#/$defs/n259_object"
        }
      },
      "required": [],
      "additionalProperties": false
    },
    "n386_Readonly": {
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
    "n385_ReadonlyArray": {
      "type": "array",
      "items": {
        "$ref": "#/$defs/n386_Readonly"
      }
    },
    "n388_Readonly": {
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
    "n387_ReadonlyArray": {
      "type": "array",
      "items": {
        "$ref": "#/$defs/n388_Readonly"
      }
    },
    "n390_StagedImageReferencePublicDto": {
      "type": "object",
      "properties": {
        "source": {
          "const": "staged_file"
        },
        "referenceId": {
          "type": "string"
        },
        "name": {
          "type": "string"
        },
        "mimeType": {
          "$ref": "#/$defs/n272_object"
        },
        "size": {
          "type": "number"
        },
        "width": {
          "type": "number"
        },
        "height": {
          "type": "number"
        },
        "previewUrl": {
          "type": "string"
        },
        "retention": {
          "const": "chat_draft"
        },
        "expiresAt": {
          "type": "string"
        }
      },
      "required": [
        "source",
        "referenceId",
        "name",
        "mimeType",
        "size",
        "width",
        "height",
        "expiresAt"
      ],
      "additionalProperties": false
    },
    "n389_Array": {
      "type": "array",
      "items": {
        "$ref": "#/$defs/n390_StagedImageReferencePublicDto"
      }
    },
    "n378_object": {
      "anyOf": [
        {
          "type": "null"
        },
        {
          "$ref": "#/$defs/n379_ChatVideoDraft"
        }
      ]
    },
    "n391___type": {
      "type": "object",
      "properties": {
        "workspaceItemId": {
          "type": "string"
        },
        "revision": {
          "type": "number"
        },
        "draft": {
          "$ref": "#/$defs/n378_object"
        }
      },
      "required": [
        "workspaceItemId",
        "revision",
        "draft"
      ],
      "additionalProperties": false
    },
    "n392_TaskOutput": {
      "type": "object",
      "properties": {
        "workspaceItemId": {
          "type": "string"
        },
        "taskId": {
          "type": "string"
        },
        "state": {
          "$ref": "#/$defs/n393_ImageTaskStatus"
        },
        "task": {
          "$ref": "#/$defs/n394_ImageOutput"
        }
      },
      "required": [
        "workspaceItemId",
        "taskId",
        "state",
        "task"
      ],
      "additionalProperties": false
    },
    "n393_ImageTaskStatus": {
      "anyOf": [
        {
          "const": "submission_unknown"
        },
        {
          "const": "queued"
        },
        {
          "const": "running"
        },
        {
          "const": "succeeded"
        },
        {
          "const": "failed"
        },
        {
          "const": "cancelled"
        }
      ]
    },
    "n394_ImageOutput": {
      "type": "object",
      "properties": {
        "updatedAt": {
          "type": "string"
        },
        "id": {
          "type": "string"
        },
        "createdAt": {
          "type": "string"
        },
        "status": {
          "$ref": "#/$defs/n393_ImageTaskStatus"
        },
        "type": {
          "$ref": "#/$defs/n395_ImageTaskType"
        },
        "startedAt": {
          "type": "string"
        },
        "finishedAt": {
          "type": "string"
        },
        "request": {
          "$ref": "#/$defs/n396_Pick"
        },
        "result": {
          "$ref": "#/$defs/n405_Pick"
        },
        "error": {
          "$ref": "#/$defs/n406___type"
        }
      },
      "required": [
        "updatedAt",
        "id",
        "createdAt",
        "status",
        "type",
        "request"
      ],
      "additionalProperties": false
    },
    "n395_ImageTaskType": {
      "anyOf": [
        {
          "const": "image_generation"
        },
        {
          "const": "image_edit"
        }
      ]
    },
    "n396_Pick": {
      "type": "object",
      "properties": {
        "modelConfigId": {
          "type": "string"
        },
        "origin": {
          "$ref": "#/$defs/n397_ImageTaskOrigin"
        },
        "prompt": {
          "type": "string"
        },
        "quality": {
          "$ref": "#/$defs/n262_object"
        },
        "editMode": {
          "$ref": "#/$defs/n400_object"
        },
        "outputFormat": {
          "$ref": "#/$defs/n263_object"
        },
        "size": {
          "type": "string"
        },
        "providerProfileId": {
          "type": "string"
        },
        "upstreamModelSnapshot": {
          "type": "string"
        },
        "configurationFingerprint": {
          "type": "string"
        },
        "count": {
          "type": "number"
        },
        "editSizeOverride": {
          "type": "string"
        },
        "referenceImageCount": {
          "type": "number"
        },
        "referenceImageNames": {
          "$ref": "#/$defs/n401_Array"
        },
        "referenceImageTotalBytes": {
          "type": "number"
        },
        "parameterSelection": {
          "$ref": "#/$defs/n402_ImageParameterSelection"
        },
        "advancedOptions": {
          "$ref": "#/$defs/n384_Readonly"
        }
      },
      "required": [
        "modelConfigId",
        "origin",
        "prompt",
        "quality",
        "outputFormat",
        "size",
        "providerProfileId",
        "upstreamModelSnapshot",
        "configurationFingerprint",
        "count"
      ],
      "additionalProperties": false
    },
    "n398___type": {
      "type": "object",
      "properties": {
        "kind": {
          "const": "chat"
        },
        "workspaceItemId": {
          "type": "string"
        }
      },
      "required": [
        "kind",
        "workspaceItemId"
      ],
      "additionalProperties": false
    },
    "n399___type": {
      "type": "object",
      "properties": {
        "kind": {
          "const": "workflow"
        },
        "workflowId": {
          "type": "string"
        },
        "nodeId": {
          "type": "string"
        },
        "runId": {
          "type": "string"
        }
      },
      "required": [
        "kind",
        "workflowId",
        "nodeId",
        "runId"
      ],
      "additionalProperties": false
    },
    "n397_ImageTaskOrigin": {
      "anyOf": [
        {
          "$ref": "#/$defs/n398___type"
        },
        {
          "$ref": "#/$defs/n399___type"
        }
      ]
    },
    "n400_object": {
      "anyOf": [
        {
          "const": "reference"
        },
        {
          "const": "masked_edit"
        }
      ]
    },
    "n401_Array": {
      "type": "array",
      "items": {
        "type": "string"
      }
    },
    "n402_ImageParameterSelection": {
      "type": "object",
      "properties": {
        "aspectRatio": {
          "$ref": "#/$defs/n403_Image2AspectRatio"
        },
        "resolutionTier": {
          "$ref": "#/$defs/n404_ImageResolutionTier"
        }
      },
      "required": [
        "aspectRatio",
        "resolutionTier"
      ],
      "additionalProperties": false
    },
    "n403_Image2AspectRatio": {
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
    "n404_ImageResolutionTier": {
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
    "n405_Pick": {
      "type": "object",
      "properties": {
        "artifactIds": {
          "$ref": "#/$defs/n401_Array"
        },
        "outputCount": {
          "type": "number"
        },
        "failedOutputCount": {
          "type": "number"
        },
        "outputContractVersion": {
          "const": 1
        }
      },
      "required": [
        "artifactIds"
      ],
      "additionalProperties": false
    },
    "n406___type": {
      "type": "object",
      "properties": {
        "code": {
          "type": "string"
        },
        "message": {
          "type": "string"
        },
        "status": {
          "type": "number"
        },
        "outputIndex": {
          "type": "number"
        },
        "outputSize": {
          "$ref": "#/$defs/n407___type"
        }
      },
      "required": [
        "message"
      ],
      "additionalProperties": false
    },
    "n407___type": {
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
    "n408_TaskCancel": {
      "type": "object",
      "properties": {
        "workspaceItemId": {
          "type": "string"
        },
        "state": {
          "$ref": "#/$defs/n393_ImageTaskStatus"
        },
        "taskId": {
          "type": "string"
        },
        "task": {
          "$ref": "#/$defs/n394_ImageOutput"
        }
      },
      "required": [
        "workspaceItemId",
        "state",
        "taskId"
      ],
      "additionalProperties": false
    },
    "n409_TaskOutput": {
      "type": "object",
      "properties": {
        "workspaceItemId": {
          "type": "string"
        },
        "taskId": {
          "type": "string"
        },
        "state": {
          "$ref": "#/$defs/n410_VideoTaskStatus"
        },
        "task": {
          "$ref": "#/$defs/n411_VideoOutput"
        }
      },
      "required": [
        "workspaceItemId",
        "taskId",
        "state",
        "task"
      ],
      "additionalProperties": false
    },
    "n410_VideoTaskStatus": {
      "anyOf": [
        {
          "const": "queued"
        },
        {
          "const": "running"
        },
        {
          "const": "succeeded"
        },
        {
          "const": "failed"
        },
        {
          "const": "cancelled"
        },
        {
          "const": "unknown"
        },
        {
          "const": "expired"
        }
      ]
    },
    "n411_VideoOutput": {
      "type": "object",
      "properties": {
        "modelConfigId": {
          "type": "string"
        },
        "updatedAt": {
          "type": "string"
        },
        "id": {
          "type": "string"
        },
        "createdAt": {
          "type": "string"
        },
        "status": {
          "$ref": "#/$defs/n410_VideoTaskStatus"
        },
        "progress": {
          "type": "string"
        },
        "completedAt": {
          "type": "string"
        },
        "error": {
          "$ref": "#/$defs/n412_VideoTaskError"
        },
        "provider": {
          "$ref": "#/$defs/n215_VideoProviderType"
        },
        "origin": {
          "$ref": "#/$defs/n413_VideoTaskOrigin"
        },
        "mode": {
          "$ref": "#/$defs/n219_VideoGenerationMode"
        },
        "prompt": {
          "type": "string"
        },
        "model": {
          "type": "string"
        },
        "conversationId": {
          "type": "string"
        },
        "providerProfileId": {
          "type": "string"
        },
        "providerConnectionId": {
          "type": "string"
        },
        "adapterId": {
          "$ref": "#/$defs/n416_VideoAdapterId"
        },
        "contractVersion": {
          "const": 1
        },
        "upstreamModel": {
          "type": "string"
        },
        "providerTaskId": {
          "type": "string"
        },
        "rawStatus": {
          "type": "string"
        },
        "usage": {
          "$ref": "#/$defs/n318_VideoTaskUsage"
        },
        "outputDurationSeconds": {
          "type": "number"
        },
        "localSaveStatus": {
          "$ref": "#/$defs/n417_VideoLocalSaveStatus"
        },
        "localSaveError": {
          "$ref": "#/$defs/n412_VideoTaskError"
        }
      },
      "required": [
        "updatedAt",
        "id",
        "createdAt",
        "status",
        "provider",
        "model"
      ],
      "additionalProperties": false
    },
    "n412_VideoTaskError": {
      "type": "object",
      "properties": {
        "code": {
          "type": "string"
        },
        "message": {
          "type": "string"
        },
        "type": {
          "type": "string"
        }
      },
      "required": [
        "message"
      ],
      "additionalProperties": false
    },
    "n414___type": {
      "type": "object",
      "properties": {
        "kind": {
          "const": "quick_generate"
        },
        "conversationId": {
          "type": "string"
        }
      },
      "required": [
        "kind"
      ],
      "additionalProperties": false
    },
    "n415___type": {
      "type": "object",
      "properties": {
        "kind": {
          "const": "workflow"
        },
        "projectId": {
          "type": "string"
        },
        "workflowId": {
          "type": "string"
        },
        "nodeId": {
          "type": "string"
        },
        "runId": {
          "type": "string"
        }
      },
      "required": [
        "kind",
        "projectId",
        "workflowId",
        "nodeId",
        "runId"
      ],
      "additionalProperties": false
    },
    "n413_VideoTaskOrigin": {
      "anyOf": [
        {
          "$ref": "#/$defs/n414___type"
        },
        {
          "$ref": "#/$defs/n415___type"
        }
      ]
    },
    "n416_VideoAdapterId": {
      "anyOf": [
        {
          "const": "volcengine.seedance"
        },
        {
          "const": "hoodmagic.seedance"
        },
        {
          "const": "minimax.h3"
        },
        {
          "const": "bailian.wan"
        },
        {
          "const": "kling.video"
        },
        {
          "const": "google.video"
        },
        {
          "const": "moyu.video"
        }
      ]
    },
    "n417_VideoLocalSaveStatus": {
      "anyOf": [
        {
          "const": "failed"
        },
        {
          "const": "pending"
        },
        {
          "const": "saved"
        }
      ]
    },
    "n418_TaskCancel": {
      "type": "object",
      "properties": {
        "workspaceItemId": {
          "type": "string"
        },
        "state": {
          "$ref": "#/$defs/n410_VideoTaskStatus"
        },
        "taskId": {
          "type": "string"
        },
        "task": {
          "$ref": "#/$defs/n411_VideoOutput"
        }
      },
      "required": [
        "workspaceItemId",
        "state",
        "taskId"
      ],
      "additionalProperties": false
    },
    "n419_object": {
      "type": "object",
      "properties": {
        "workspaceItemId": {
          "type": "string"
        },
        "taskId": {
          "type": "string"
        },
        "state": {
          "$ref": "#/$defs/n410_VideoTaskStatus"
        },
        "task": {
          "$ref": "#/$defs/n411_VideoOutput"
        },
        "original": {
          "$ref": "#/$defs/n420___type"
        },
        "media": {
          "$ref": "#/$defs/n421___type"
        }
      },
      "required": [
        "workspaceItemId",
        "taskId",
        "state",
        "task",
        "original",
        "media"
      ],
      "additionalProperties": false
    },
    "n420___type": {
      "type": "object",
      "properties": {
        "id": {
          "type": "string"
        },
        "sha256": {
          "type": "string"
        },
        "sizeBytes": {
          "type": "number"
        }
      },
      "required": [
        "id",
        "sha256",
        "sizeBytes"
      ],
      "additionalProperties": false
    },
    "n421___type": {
      "type": "object",
      "properties": {
        "mimeType": {
          "const": "video/mp4"
        },
        "width": {
          "type": "number"
        },
        "height": {
          "type": "number"
        },
        "durationSeconds": {
          "type": "number"
        }
      },
      "required": [
        "mimeType",
        "width",
        "height",
        "durationSeconds"
      ],
      "additionalProperties": false
    },
    "n422_Readonly": {
      "type": "object",
      "properties": {
        "operationId": {
          "type": "string"
        },
        "state": {
          "const": "published"
        },
        "targetWorkspaceItemId": {
          "type": "string"
        },
        "targetTitle": {
          "type": "string"
        },
        "workflowId": {
          "type": "string"
        },
        "nodeId": {
          "type": "string"
        },
        "runId": {
          "type": "string"
        },
        "artifactId": {
          "type": "string"
        },
        "graphRevision": {
          "type": "number"
        },
        "conversion": {
          "type": "boolean"
        }
      },
      "required": [
        "operationId",
        "state",
        "targetWorkspaceItemId",
        "targetTitle",
        "workflowId",
        "nodeId",
        "runId",
        "artifactId",
        "graphRevision"
      ],
      "additionalProperties": false
    },
    "n423_CanvasResult": {
      "type": "object",
      "properties": {
        "commandId": {
          "type": "string"
        },
        "graphRevision": {
          "type": "number"
        },
        "changedNodeIds": {
          "$ref": "#/$defs/n21_ReadonlyArray"
        },
        "changedEdgeIds": {
          "$ref": "#/$defs/n21_ReadonlyArray"
        },
        "nodeIdentityAssignments": {
          "$ref": "#/$defs/n48_ReadonlyArray"
        },
        "duplicate": {
          "type": "boolean"
        },
        "workflow": {
          "$ref": "#/$defs/n50_WorkflowOutput"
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
    "n424_NativeCanvasRenderReceipt": {
      "type": "object",
      "properties": {
        "operationId": {
          "type": "string"
        },
        "workflowId": {
          "type": "string"
        },
        "nodeId": {
          "type": "string"
        },
        "durationMs": {
          "type": "number"
        },
        "state": {
          "$ref": "#/$defs/n425_object"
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
          "$ref": "#/$defs/n426_ReadonlyArray"
        }
      },
      "required": [
        "operationId",
        "workflowId",
        "nodeId",
        "state",
        "sequenceRevision",
        "current"
      ],
      "additionalProperties": false
    },
    "n425_object": {
      "anyOf": [
        {
          "const": "running"
        },
        {
          "const": "succeeded"
        },
        {
          "const": "failed"
        },
        {
          "const": "cancelled"
        },
        {
          "const": "unknown"
        }
      ]
    },
    "n427___type": {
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
    "n426_ReadonlyArray": {
      "type": "array",
      "items": {
        "$ref": "#/$defs/n427___type"
      }
    },
    "n428_object": {
      "anyOf": [
        {
          "type": "null"
        },
        {
          "$ref": "#/$defs/n424_NativeCanvasRenderReceipt"
        }
      ]
    },
    "n429_Readonly": {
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
          "$ref": "#/$defs/n425_object"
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
          "$ref": "#/$defs/n430___type"
        },
        "audioStatus": {
          "$ref": "#/$defs/n435_object"
        },
        "timestampMs": {
          "type": "number"
        },
        "durationMs": {
          "type": "number"
        },
        "artifacts": {
          "$ref": "#/$defs/n436_ReadonlyArray"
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
    "n430___type": {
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
          "$ref": "#/$defs/n431_ReadonlyArray"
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
    "n432___type": {
      "type": "object",
      "properties": {
        "edgeId": {
          "type": "string"
        },
        "sourceNodeId": {
          "type": "string"
        },
        "sourcePort": {
          "$ref": "#/$defs/n433_object"
        },
        "targetTrack": {
          "$ref": "#/$defs/n434_object"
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
    "n433_object": {
      "anyOf": [
        {
          "const": "silentVideo"
        },
        {
          "const": "separatedAudio"
        }
      ]
    },
    "n434_object": {
      "anyOf": [
        {
          "const": "sequencePicture"
        },
        {
          "const": "sequenceAudio"
        }
      ]
    },
    "n431_ReadonlyArray": {
      "type": "array",
      "items": {
        "$ref": "#/$defs/n432___type"
      }
    },
    "n435_object": {
      "anyOf": [
        {
          "const": "extracted"
        },
        {
          "const": "no_track"
        }
      ]
    },
    "n437___type": {
      "type": "object",
      "properties": {
        "role": {
          "$ref": "#/$defs/n143_object"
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
    "n436_ReadonlyArray": {
      "type": "array",
      "items": {
        "$ref": "#/$defs/n437___type"
      }
    },
    "n438_object": {
      "anyOf": [
        {
          "type": "null"
        },
        {
          "$ref": "#/$defs/n429_Readonly"
        }
      ]
    },
    "n439_Readonly": {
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
          "$ref": "#/$defs/n108_object"
        },
        "fingerprint": {
          "type": "string"
        },
        "diagnostics": {
          "$ref": "#/$defs/n440_ReadonlyArray"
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
    "n441_Readonly": {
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
    "n440_ReadonlyArray": {
      "type": "array",
      "items": {
        "$ref": "#/$defs/n441_Readonly"
      }
    },
    "n443_Readonly": {
      "type": "object",
      "properties": {
        "ok": {
          "const": false
        },
        "code": {
          "$ref": "#/$defs/n444_CanvasAssetBindingFailureCode"
        }
      },
      "required": [
        "ok",
        "code"
      ],
      "additionalProperties": false
    },
    "n444_CanvasAssetBindingFailureCode": {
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
    "n445_object": {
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
          "$ref": "#/$defs/n446___type"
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
    "n446___type": {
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
    "n442_NativeCanvasAssetBindingResult": {
      "anyOf": [
        {
          "$ref": "#/$defs/n443_Readonly"
        },
        {
          "$ref": "#/$defs/n445_object"
        }
      ]
    },
    "n448_Readonly": {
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
    "n449_Readonly": {
      "type": "object",
      "properties": {
        "ok": {
          "const": false
        },
        "code": {
          "$ref": "#/$defs/n450_CanvasAssetDetachFailureCode"
        }
      },
      "required": [
        "ok",
        "code"
      ],
      "additionalProperties": false
    },
    "n450_CanvasAssetDetachFailureCode": {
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
    "n447_DetachCanvasAssetResult": {
      "anyOf": [
        {
          "$ref": "#/$defs/n448_Readonly"
        },
        {
          "$ref": "#/$defs/n449_Readonly"
        }
      ]
    },
    "n451___type": {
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
    "n453_Readonly": {
      "type": "object",
      "properties": {
        "id": {
          "type": "string"
        },
        "kind": {
          "$ref": "#/$defs/n454_CreativeEntityKind"
        },
        "projectId": {
          "$ref": "#/$defs/n352_object"
        },
        "revision": {
          "type": "number"
        },
        "value": {
          "$ref": "#/$defs/n455___type"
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
        "kind",
        "revision",
        "value",
        "createdAt",
        "updatedAt"
      ],
      "additionalProperties": false
    },
    "n454_CreativeEntityKind": {
      "anyOf": [
        {
          "const": "document"
        },
        {
          "const": "task"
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
          "const": "settings"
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
    "n455___type": {
      "type": "object",
      "properties": {
        "workspaceItemId": {
          "type": "string"
        },
        "taskKind": {
          "$ref": "#/$defs/n456_object"
        },
        "sortOrder": {
          "type": "number"
        },
        "operationId": {
          "type": "string"
        },
        "phase": {
          "$ref": "#/$defs/n457_object"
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
    "n456_object": {
      "anyOf": [
        {
          "const": "canvas"
        },
        {
          "const": "chat"
        }
      ]
    },
    "n457_object": {
      "anyOf": [
        {
          "const": "prepared"
        },
        {
          "const": "committed"
        }
      ]
    },
    "n452_Array": {
      "type": "array",
      "items": {
        "$ref": "#/$defs/n453_Readonly"
      }
    },
    "n458_LibraryPageOutput": {
      "type": "object",
      "properties": {
        "revision": {
          "type": "number"
        },
        "total": {
          "type": "number"
        },
        "nextCursor": {
          "type": "string"
        },
        "scope": {
          "$ref": "#/$defs/n459_LibraryScope"
        },
        "folders": {
          "$ref": "#/$defs/n462_ReadonlyArray"
        },
        "searchScope": {
          "const": "known-library"
        },
        "items": {
          "$ref": "#/$defs/n464_ReadonlyArray"
        }
      },
      "required": [
        "revision",
        "total",
        "scope",
        "folders",
        "searchScope",
        "items"
      ],
      "additionalProperties": false
    },
    "n460_Readonly": {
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
    "n461_Readonly": {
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
    "n459_LibraryScope": {
      "anyOf": [
        {
          "$ref": "#/$defs/n460_Readonly"
        },
        {
          "$ref": "#/$defs/n461_Readonly"
        }
      ]
    },
    "n463_Readonly": {
      "type": "object",
      "properties": {
        "id": {
          "type": "string"
        },
        "name": {
          "type": "string"
        },
        "scope": {
          "$ref": "#/$defs/n459_LibraryScope"
        },
        "parentId": {
          "$ref": "#/$defs/n1_object"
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
    "n462_ReadonlyArray": {
      "type": "array",
      "items": {
        "$ref": "#/$defs/n463_Readonly"
      }
    },
    "n465___type": {
      "type": "object",
      "properties": {
        "entry": {
          "$ref": "#/$defs/n466_LibraryEntryOutput"
        },
        "placement": {
          "$ref": "#/$defs/n467_Readonly"
        }
      },
      "required": [
        "entry",
        "placement"
      ],
      "additionalProperties": false
    },
    "n466_LibraryEntryOutput": {
      "type": "object",
      "properties": {
        "revision": {
          "type": "number"
        },
        "updatedAt": {
          "type": "string"
        },
        "id": {
          "type": "string"
        },
        "createdAt": {
          "type": "string"
        },
        "source": {
          "$ref": "#/$defs/n343_LibrarySourceRef"
        },
        "availability": {
          "$ref": "#/$defs/n355_object"
        },
        "width": {
          "type": "number"
        },
        "height": {
          "type": "number"
        },
        "durationMs": {
          "type": "number"
        },
        "mimeType": {
          "type": "string"
        },
        "sizeBytes": {
          "type": "number"
        },
        "categories": {
          "$ref": "#/$defs/n341_ReadonlyArray"
        },
        "legacyRegistrationUnavailable": {
          "type": "boolean"
        },
        "contentKind": {
          "$ref": "#/$defs/n342_object"
        },
        "title": {
          "type": "string"
        },
        "previewState": {
          "$ref": "#/$defs/n353_LibraryPreviewStatus"
        },
        "originalFileExtension": {
          "$ref": "#/$defs/n352_object"
        },
        "recordedOrigin": {
          "$ref": "#/$defs/n354_object"
        }
      },
      "required": [
        "revision",
        "updatedAt",
        "id",
        "createdAt",
        "source",
        "availability",
        "contentKind",
        "title"
      ],
      "additionalProperties": false
    },
    "n467_Readonly": {
      "type": "object",
      "properties": {
        "id": {
          "type": "string"
        },
        "entryId": {
          "type": "string"
        },
        "scope": {
          "$ref": "#/$defs/n459_LibraryScope"
        },
        "folderId": {
          "$ref": "#/$defs/n1_object"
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
    "n464_ReadonlyArray": {
      "type": "array",
      "items": {
        "$ref": "#/$defs/n465___type"
      }
    },
    "n468_Readonly": {
      "type": "object",
      "properties": {
        "category": {
          "const": "portrait"
        },
        "id": {
          "type": "string"
        },
        "scope": {
          "$ref": "#/$defs/n459_LibraryScope"
        },
        "folderId": {
          "$ref": "#/$defs/n1_object"
        },
        "state": {
          "$ref": "#/$defs/n469_object"
        },
        "items": {
          "$ref": "#/$defs/n470_ReadonlyArray"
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
    "n469_object": {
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
    "n471_Readonly": {
      "type": "object",
      "properties": {
        "id": {
          "type": "string"
        },
        "name": {
          "type": "string"
        },
        "state": {
          "$ref": "#/$defs/n472_LibraryImportItemState"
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
          "$ref": "#/$defs/n473_object"
        }
      },
      "required": [
        "id",
        "name",
        "state"
      ],
      "additionalProperties": false
    },
    "n472_LibraryImportItemState": {
      "anyOf": [
        {
          "const": "preparing"
        },
        {
          "const": "queued"
        },
        {
          "const": "succeeded"
        },
        {
          "const": "failed"
        },
        {
          "const": "cancelled"
        },
        {
          "const": "uploading"
        },
        {
          "const": "registering"
        },
        {
          "const": "not_started"
        }
      ]
    },
    "n473_object": {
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
    "n470_ReadonlyArray": {
      "type": "array",
      "items": {
        "$ref": "#/$defs/n471_Readonly"
      }
    },
    "n474_LibraryPreviewOutput": {
      "type": "object",
      "properties": {
        "text": {
          "type": "string"
        },
        "kind": {
          "$ref": "#/$defs/n342_object"
        },
        "format": {
          "$ref": "#/$defs/n475_object"
        },
        "previewError": {
          "$ref": "#/$defs/n476_object"
        },
        "warning": {
          "$ref": "#/$defs/n477_object"
        },
        "entry": {
          "$ref": "#/$defs/n466_LibraryEntryOutput"
        }
      },
      "required": [
        "kind",
        "entry"
      ],
      "additionalProperties": false
    },
    "n475_object": {
      "anyOf": [
        {
          "const": "markdown"
        },
        {
          "const": "plain"
        }
      ]
    },
    "n476_object": {
      "anyOf": [
        {
          "const": "size-limit"
        },
        {
          "const": "content-mismatch"
        }
      ]
    },
    "n477_object": {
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
    "n478___type": {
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
    "n479_LibraryAssetOutput": {
      "type": "object",
      "properties": {
        "updatedAt": {
          "type": "string"
        },
        "id": {
          "type": "string"
        },
        "createdAt": {
          "type": "string"
        },
        "status": {
          "$ref": "#/$defs/n112_AssetStatus"
        },
        "error": {
          "type": "string"
        },
        "name": {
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
        "mimeType": {
          "type": "string"
        },
        "sizeBytes": {
          "type": "number"
        },
        "assetType": {
          "$ref": "#/$defs/n480_AssetType"
        },
        "sourceType": {
          "$ref": "#/$defs/n481_AssetSourceType"
        },
        "libraryKind": {
          "$ref": "#/$defs/n482_AssetLibraryKind"
        },
        "videoInputMediaFacts": {
          "$ref": "#/$defs/n483_Readonly"
        },
        "directorExportId": {
          "type": "string"
        },
        "librarySelection": {
          "$ref": "#/$defs/n484_Readonly"
        },
        "libraryOrigin": {
          "$ref": "#/$defs/n485_object"
        },
        "originalAvailability": {
          "$ref": "#/$defs/n486_object"
        }
      },
      "required": [
        "id",
        "status",
        "name",
        "assetType"
      ],
      "additionalProperties": false
    },
    "n480_AssetType": {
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
    "n481_AssetSourceType": {
      "anyOf": [
        {
          "const": "remote"
        },
        {
          "const": "local_file"
        }
      ]
    },
    "n482_AssetLibraryKind": {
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
    "n483_Readonly": {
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
    "n484_Readonly": {
      "type": "object",
      "properties": {
        "entryId": {
          "type": "string"
        },
        "placementId": {
          "type": "string"
        },
        "origin": {
          "$ref": "#/$defs/n485_object"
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
    "n485_object": {
      "anyOf": [
        {
          "const": "local"
        },
        {
          "const": "cloud"
        }
      ]
    },
    "n486_object": {
      "anyOf": [
        {
          "const": "available"
        },
        {
          "const": "missing"
        },
        {
          "const": "unknown"
        }
      ]
    },
    "n487_Readonly": {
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
          "$ref": "#/$defs/n21_ReadonlyArray"
        }
      },
      "required": [
        "operationId",
        "revision",
        "changedPlacementIds"
      ],
      "additionalProperties": false
    },
    "n488_Array": {
      "type": "array",
      "items": {
        "$ref": "#/$defs/n468_Readonly"
      }
    },
    "n489_TemplatePageOutput": {
      "type": "object",
      "properties": {
        "revision": {
          "type": "number"
        },
        "total": {
          "type": "number"
        },
        "nextCursor": {
          "type": "string"
        },
        "folders": {
          "$ref": "#/$defs/n490_ReadonlyArray"
        },
        "items": {
          "$ref": "#/$defs/n492_ReadonlyArray"
        }
      },
      "required": [
        "revision",
        "total",
        "folders",
        "items"
      ],
      "additionalProperties": false
    },
    "n491_Readonly": {
      "type": "object",
      "properties": {
        "id": {
          "type": "string"
        },
        "name": {
          "type": "string"
        },
        "parentId": {
          "$ref": "#/$defs/n1_object"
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
    "n490_ReadonlyArray": {
      "type": "array",
      "items": {
        "$ref": "#/$defs/n491_Readonly"
      }
    },
    "n493_TemplateSummaryOutput": {
      "type": "object",
      "properties": {
        "revision": {
          "type": "number"
        },
        "updatedAt": {
          "type": "string"
        },
        "id": {
          "type": "string"
        },
        "createdAt": {
          "type": "string"
        },
        "deletedAt": {
          "type": "string"
        },
        "kind": {
          "$ref": "#/$defs/n494_WorkbenchTemplateKind"
        },
        "version": {
          "type": "number"
        },
        "description": {
          "type": "string"
        },
        "title": {
          "type": "string"
        },
        "outputCount": {
          "type": "number"
        },
        "folderId": {
          "$ref": "#/$defs/n1_object"
        },
        "tags": {
          "$ref": "#/$defs/n21_ReadonlyArray"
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
        "requiredSlotCount": {
          "type": "number"
        }
      },
      "required": [
        "revision",
        "updatedAt",
        "id",
        "createdAt",
        "kind",
        "version",
        "description",
        "title",
        "folderId",
        "tags",
        "favorite",
        "legacyCompatibility"
      ],
      "additionalProperties": false
    },
    "n494_WorkbenchTemplateKind": {
      "anyOf": [
        {
          "const": "canvas"
        },
        {
          "const": "prompt"
        }
      ]
    },
    "n492_ReadonlyArray": {
      "type": "array",
      "items": {
        "$ref": "#/$defs/n493_TemplateSummaryOutput"
      }
    },
    "n495_TemplateDetailOutput": {
      "type": "object",
      "properties": {
        "prompt": {
          "type": "string"
        },
        "sequenceVersionDiff": {
          "$ref": "#/$defs/n496_SequenceTemplateVersionDiff"
        },
        "template": {
          "$ref": "#/$defs/n493_TemplateSummaryOutput"
        },
        "canvas": {
          "$ref": "#/$defs/n517_TemplateVersionOutput"
        },
        "versions": {
          "$ref": "#/$defs/n529_ReadonlyArray"
        }
      },
      "required": [
        "template",
        "versions"
      ],
      "additionalProperties": false
    },
    "n497_Readonly": {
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
    "n498_Readonly": {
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
          "$ref": "#/$defs/n499_Readonly"
        },
        "clips": {
          "$ref": "#/$defs/n500_ReadonlyArray"
        },
        "slots": {
          "$ref": "#/$defs/n505_ReadonlyArray"
        },
        "audioClips": {
          "$ref": "#/$defs/n511_ReadonlyArray"
        },
        "subtitleCues": {
          "$ref": "#/$defs/n514_ReadonlyArray"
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
    "n499_Readonly": {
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
    "n501_Readonly": {
      "type": "object",
      "properties": {
        "position": {
          "type": "number"
        },
        "before": {
          "$ref": "#/$defs/n502_SequenceTemplateClipTiming"
        },
        "after": {
          "$ref": "#/$defs/n502_SequenceTemplateClipTiming"
        }
      },
      "required": [
        "position"
      ],
      "additionalProperties": false
    },
    "n503_object": {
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
    "n504_object": {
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
    "n502_SequenceTemplateClipTiming": {
      "anyOf": [
        {
          "$ref": "#/$defs/n503_object"
        },
        {
          "$ref": "#/$defs/n504_object"
        }
      ]
    },
    "n500_ReadonlyArray": {
      "type": "array",
      "items": {
        "$ref": "#/$defs/n501_Readonly"
      }
    },
    "n506_Readonly": {
      "type": "object",
      "properties": {
        "position": {
          "type": "number"
        },
        "before": {
          "$ref": "#/$defs/n507_SequenceTemplateDiffSlot"
        },
        "after": {
          "$ref": "#/$defs/n507_SequenceTemplateDiffSlot"
        }
      },
      "required": [
        "position"
      ],
      "additionalProperties": false
    },
    "n508_Readonly": {
      "type": "object",
      "properties": {
        "label": {
          "type": "string"
        },
        "mediaKind": {
          "$ref": "#/$defs/n509_object"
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
    "n509_object": {
      "anyOf": [
        {
          "const": "audio"
        },
        {
          "const": "video"
        }
      ]
    },
    "n510_Readonly": {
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
    "n507_SequenceTemplateDiffSlot": {
      "anyOf": [
        {
          "$ref": "#/$defs/n508_Readonly"
        },
        {
          "$ref": "#/$defs/n510_Readonly"
        }
      ]
    },
    "n505_ReadonlyArray": {
      "type": "array",
      "items": {
        "$ref": "#/$defs/n506_Readonly"
      }
    },
    "n512_Readonly": {
      "type": "object",
      "properties": {
        "position": {
          "type": "number"
        },
        "before": {
          "$ref": "#/$defs/n513_SequenceTemplateAudioClipTiming"
        },
        "after": {
          "$ref": "#/$defs/n513_SequenceTemplateAudioClipTiming"
        }
      },
      "required": [
        "position"
      ],
      "additionalProperties": false
    },
    "n513_SequenceTemplateAudioClipTiming": {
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
    "n511_ReadonlyArray": {
      "type": "array",
      "items": {
        "$ref": "#/$defs/n512_Readonly"
      }
    },
    "n515_Readonly": {
      "type": "object",
      "properties": {
        "position": {
          "type": "number"
        },
        "before": {
          "$ref": "#/$defs/n516_Readonly"
        },
        "after": {
          "$ref": "#/$defs/n516_Readonly"
        }
      },
      "required": [
        "position"
      ],
      "additionalProperties": false
    },
    "n516_Readonly": {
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
    "n514_ReadonlyArray": {
      "type": "array",
      "items": {
        "$ref": "#/$defs/n515_Readonly"
      }
    },
    "n496_SequenceTemplateVersionDiff": {
      "anyOf": [
        {
          "$ref": "#/$defs/n497_Readonly"
        },
        {
          "$ref": "#/$defs/n498_Readonly"
        }
      ]
    },
    "n517_TemplateVersionOutput": {
      "type": "object",
      "properties": {
        "createdAt": {
          "type": "string"
        },
        "version": {
          "type": "number"
        },
        "templateId": {
          "type": "string"
        },
        "title": {
          "type": "string"
        },
        "outputCount": {
          "type": "number"
        },
        "nodeCount": {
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
          "$ref": "#/$defs/n518_ReadonlyArray"
        },
        "externalDependencies": {
          "$ref": "#/$defs/n521_ReadonlyArray"
        },
        "runtimeBindingHints": {
          "$ref": "#/$defs/n526_ReadonlyArray"
        }
      },
      "required": [
        "createdAt",
        "version",
        "templateId",
        "title",
        "outputCount",
        "nodeCount",
        "edgeCount",
        "originalBytes",
        "includesExamples",
        "requiredSlots",
        "externalDependencies",
        "runtimeBindingHints"
      ],
      "additionalProperties": false
    },
    "n519_Readonly": {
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
          "$ref": "#/$defs/n108_object"
        },
        "required": {
          "type": "boolean"
        },
        "reason": {
          "$ref": "#/$defs/n520_object"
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
    "n520_object": {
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
    "n518_ReadonlyArray": {
      "type": "array",
      "items": {
        "$ref": "#/$defs/n519_Readonly"
      }
    },
    "n522_Readonly": {
      "type": "object",
      "properties": {
        "id": {
          "type": "string"
        },
        "kind": {
          "$ref": "#/$defs/n523_object"
        },
        "label": {
          "type": "string"
        },
        "reason": {
          "type": "string"
        },
        "references": {
          "$ref": "#/$defs/n524_ReadonlyArray"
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
    "n523_object": {
      "anyOf": [
        {
          "const": "provider_asset"
        },
        {
          "const": "missing_original"
        },
        {
          "const": "remote_asset"
        },
        {
          "const": "private_link"
        },
        {
          "const": "voice_resource"
        }
      ]
    },
    "n525___type": {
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
    "n524_ReadonlyArray": {
      "type": "array",
      "items": {
        "$ref": "#/$defs/n525___type"
      }
    },
    "n521_ReadonlyArray": {
      "type": "array",
      "items": {
        "$ref": "#/$defs/n522_Readonly"
      }
    },
    "n527_Readonly": {
      "type": "object",
      "properties": {
        "nodeId": {
          "type": "string"
        },
        "mediaKind": {
          "$ref": "#/$defs/n528_ImportedResultMedia"
        },
        "providerLabel": {
          "type": "string"
        },
        "modelLabel": {
          "type": "string"
        },
        "requiredCapabilities": {
          "$ref": "#/$defs/n21_ReadonlyArray"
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
    "n528_ImportedResultMedia": {
      "anyOf": [
        {
          "const": "text"
        },
        {
          "const": "audio"
        },
        {
          "const": "image"
        },
        {
          "const": "video"
        }
      ]
    },
    "n526_ReadonlyArray": {
      "type": "array",
      "items": {
        "$ref": "#/$defs/n527_Readonly"
      }
    },
    "n529_ReadonlyArray": {
      "type": "array",
      "items": {
        "$ref": "#/$defs/n517_TemplateVersionOutput"
      }
    },
    "n530_Readonly": {
      "type": "object",
      "properties": {
        "destination": {
          "$ref": "#/$defs/n531_ProjectImportDestination"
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
          "$ref": "#/$defs/n534_object"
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
          "$ref": "#/$defs/n521_ReadonlyArray"
        },
        "runtimeBindingHints": {
          "$ref": "#/$defs/n526_ReadonlyArray"
        },
        "state": {
          "$ref": "#/$defs/n535_object"
        },
        "published": {
          "$ref": "#/$defs/n536___type"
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
    "n532_Readonly": {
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
    "n533_Readonly": {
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
    "n531_ProjectImportDestination": {
      "anyOf": [
        {
          "$ref": "#/$defs/n532_Readonly"
        },
        {
          "$ref": "#/$defs/n533_Readonly"
        }
      ]
    },
    "n534_object": {
      "anyOf": [
        {
          "const": "folder"
        },
        {
          "const": "zip"
        }
      ]
    },
    "n535_object": {
      "anyOf": [
        {
          "const": "prepared"
        },
        {
          "const": "failed"
        },
        {
          "const": "cancelled"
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
    "n536___type": {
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
    "n537_TemplateSaveOutput": {
      "type": "object",
      "properties": {
        "operationId": {
          "type": "string"
        },
        "metadata": {
          "$ref": "#/$defs/n538_Readonly"
        },
        "graphRevision": {
          "$ref": "#/$defs/n539_object"
        },
        "state": {
          "$ref": "#/$defs/n540_object"
        },
        "templateId": {
          "type": "string"
        },
        "outputCount": {
          "type": "number"
        },
        "nodeCount": {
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
          "$ref": "#/$defs/n518_ReadonlyArray"
        },
        "externalDependencies": {
          "$ref": "#/$defs/n521_ReadonlyArray"
        },
        "runtimeBindingHints": {
          "$ref": "#/$defs/n526_ReadonlyArray"
        },
        "expectedTemplateRevision": {
          "type": "number"
        },
        "sourceKind": {
          "$ref": "#/$defs/n541_object"
        },
        "avRecipe": {
          "$ref": "#/$defs/n542_Readonly"
        },
        "savedTemplate": {
          "$ref": "#/$defs/n493_TemplateSummaryOutput"
        }
      },
      "required": [
        "operationId",
        "metadata",
        "graphRevision",
        "state",
        "outputCount",
        "nodeCount",
        "edgeCount",
        "originalBytes",
        "includesExamples",
        "requiredSlots",
        "externalDependencies",
        "runtimeBindingHints",
        "sourceKind"
      ],
      "additionalProperties": false
    },
    "n538_Readonly": {
      "type": "object",
      "properties": {
        "title": {
          "type": "string"
        },
        "description": {
          "type": "string"
        },
        "tags": {
          "$ref": "#/$defs/n21_ReadonlyArray"
        },
        "favorite": {
          "type": "boolean"
        },
        "folderId": {
          "$ref": "#/$defs/n1_object"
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
    "n539_object": {
      "anyOf": [
        {
          "type": "null"
        },
        {
          "type": "number"
        }
      ]
    },
    "n540_object": {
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
    "n541_object": {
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
    "n542_Readonly": {
      "type": "object",
      "properties": {
        "fixedOriginals": {
          "$ref": "#/$defs/n543_ReadonlyArray"
        },
        "subtitles": {
          "$ref": "#/$defs/n545_ReadonlyArray"
        },
        "input": {
          "$ref": "#/$defs/n547___type"
        },
        "clips": {
          "$ref": "#/$defs/n548_ReadonlyArray"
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
    "n544___type": {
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
    "n543_ReadonlyArray": {
      "type": "array",
      "items": {
        "$ref": "#/$defs/n544___type"
      }
    },
    "n546___type": {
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
    "n545_ReadonlyArray": {
      "type": "array",
      "items": {
        "$ref": "#/$defs/n546___type"
      }
    },
    "n547___type": {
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
    "n549_Readonly": {
      "type": "object",
      "properties": {
        "port": {
          "$ref": "#/$defs/n433_object"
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
    "n548_ReadonlyArray": {
      "type": "array",
      "items": {
        "$ref": "#/$defs/n549_Readonly"
      }
    },
    "n550___type": {
      "type": "object",
      "properties": {
        "workspaceItemId": {
          "type": "string"
        },
        "workflow": {
          "$ref": "#/$defs/n50_WorkflowOutput"
        },
        "beforeWorkflow": {
          "$ref": "#/$defs/n50_WorkflowOutput"
        }
      },
      "required": [
        "workspaceItemId",
        "workflow"
      ],
      "additionalProperties": false
    },
    "n551_Readonly": {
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
          "$ref": "#/$defs/n534_object"
        },
        "snapshotCreatedAt": {
          "type": "string"
        },
        "state": {
          "$ref": "#/$defs/n552_object"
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
          "$ref": "#/$defs/n553_ReadonlyArray"
        },
        "offlineComplete": {
          "type": "boolean"
        },
        "externalDependencies": {
          "$ref": "#/$defs/n521_ReadonlyArray"
        },
        "runtimeBindingHints": {
          "$ref": "#/$defs/n526_ReadonlyArray"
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
    "n552_object": {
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
    "n554_Readonly": {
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
          "$ref": "#/$defs/n555_ReadonlyArray"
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
    "n555_ReadonlyArray": {
      "type": "array",
      "items": {
        "$ref": "#/$defs/n80_EditSequenceOutputPort"
      }
    },
    "n553_ReadonlyArray": {
      "type": "array",
      "items": {
        "$ref": "#/$defs/n554_Readonly"
      }
    },
    "n556___type": {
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
    "n557_object": {
      "anyOf": [
        {
          "type": "null"
        },
        {
          "$ref": "#/$defs/n530_Readonly"
        }
      ]
    },
    "n558_Readonly": {
      "type": "object",
      "properties": {
        "schemaVersion": {
          "const": 1
        },
        "models": {
          "$ref": "#/$defs/n559_ReadonlyArray"
        },
        "defaults": {
          "$ref": "#/$defs/n659_Readonly"
        },
        "retiredModels": {
          "$ref": "#/$defs/n660_ReadonlyArray"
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
    "n561_Readonly": {
      "type": "object",
      "properties": {
        "modelConfigId": {
          "type": "string"
        },
        "mediaKind": {
          "const": "text"
        },
        "display": {
          "$ref": "#/$defs/n562_Readonly"
        },
        "capabilities": {
          "$ref": "#/$defs/n563_Readonly"
        },
        "readiness": {
          "$ref": "#/$defs/n579_object"
        },
        "surfaces": {
          "$ref": "#/$defs/n580_Readonly"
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
    "n562_Readonly": {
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
    "n563_Readonly": {
      "type": "object",
      "properties": {
        "supportsImageInput": {
          "type": "boolean"
        },
        "maxInputChars": {
          "type": "number"
        },
        "inputPolicy": {
          "$ref": "#/$defs/n564_Readonly"
        }
      },
      "required": [
        "supportsImageInput",
        "maxInputChars"
      ],
      "additionalProperties": false
    },
    "n564_Readonly": {
      "type": "object",
      "properties": {
        "version": {
          "const": 1
        },
        "revision": {
          "const": "text-input-policy-2026-10-15"
        },
        "source": {
          "$ref": "#/$defs/n565_object"
        },
        "accountValidation": {
          "const": "unverified"
        },
        "accountRestriction": {
          "const": "existing-active-users-only"
        },
        "regionRestriction": {
          "$ref": "#/$defs/n566_object"
        },
        "parameters": {
          "$ref": "#/$defs/n567_Readonly"
        },
        "acceptedMediaKinds": {
          "$ref": "#/$defs/n569_ReadonlyArray"
        },
        "markdown": {
          "$ref": "#/$defs/n570_Readonly"
        },
        "image": {
          "$ref": "#/$defs/n571_Readonly"
        },
        "video": {
          "$ref": "#/$defs/n574_Readonly"
        },
        "audio": {
          "$ref": "#/$defs/n576_Readonly"
        },
        "videoAudio": {
          "$ref": "#/$defs/n577_Readonly"
        },
        "mixedInputs": {
          "$ref": "#/$defs/n578_Readonly"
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
    "n565_object": {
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
    "n566_object": {
      "anyOf": [
        {
          "const": "beijing"
        },
        {
          "const": "singapore"
        }
      ]
    },
    "n567_Readonly": {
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
          "$ref": "#/$defs/n568_object"
        }
      },
      "required": [
        "maxOutputTokens"
      ],
      "additionalProperties": false
    },
    "n568_object": {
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
    "n569_ReadonlyArray": {
      "type": "array",
      "items": {
        "$ref": "#/$defs/n143_object"
      }
    },
    "n570_Readonly": {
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
    "n571_Readonly": {
      "type": "object",
      "properties": {
        "mode": {
          "$ref": "#/$defs/n572_object"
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
          "$ref": "#/$defs/n573_object"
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
    "n572_object": {
      "anyOf": [
        {
          "const": "native"
        },
        {
          "const": "blocked"
        }
      ]
    },
    "n573_object": {
      "anyOf": [
        {
          "const": "image_url"
        },
        {
          "const": "input_image"
        }
      ]
    },
    "n574_Readonly": {
      "type": "object",
      "properties": {
        "mode": {
          "$ref": "#/$defs/n575_object"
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
    "n575_object": {
      "anyOf": [
        {
          "const": "frame-analysis"
        },
        {
          "const": "blocked"
        }
      ]
    },
    "n576_Readonly": {
      "type": "object",
      "properties": {
        "mode": {
          "$ref": "#/$defs/n307_object"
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
    "n577_Readonly": {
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
    "n578_Readonly": {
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
    "n579_object": {
      "anyOf": [
        {
          "const": "ready"
        },
        {
          "const": "unavailable"
        }
      ]
    },
    "n580_Readonly": {
      "type": "object",
      "properties": {
        "chat": {
          "$ref": "#/$defs/n581_RendererGenerationSurfaceAvailability"
        },
        "canvas": {
          "$ref": "#/$defs/n581_RendererGenerationSurfaceAvailability"
        }
      },
      "required": [
        "chat",
        "canvas"
      ],
      "additionalProperties": false
    },
    "n581_RendererGenerationSurfaceAvailability": {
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
    "n582_Readonly": {
      "type": "object",
      "properties": {
        "modelConfigId": {
          "type": "string"
        },
        "mediaKind": {
          "const": "image"
        },
        "display": {
          "$ref": "#/$defs/n583_Readonly"
        },
        "capabilities": {
          "$ref": "#/$defs/n584_Readonly"
        },
        "readiness": {
          "$ref": "#/$defs/n579_object"
        },
        "surfaces": {
          "$ref": "#/$defs/n593_Readonly"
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
    "n583_Readonly": {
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
    "n584_Readonly": {
      "type": "object",
      "properties": {
        "sourceDefinedOutput": {
          "type": "boolean"
        },
        "promptRequirement": {
          "$ref": "#/$defs/n585_object"
        },
        "advancedOptions": {
          "$ref": "#/$defs/n586_Readonly"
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
          "$ref": "#/$defs/n589_ReadonlyArray"
        },
        "supportedSizes": {
          "$ref": "#/$defs/n21_ReadonlyArray"
        },
        "defaultSize2k": {
          "type": "string"
        },
        "defaultSize4k": {
          "type": "string"
        },
        "supportedQualities": {
          "$ref": "#/$defs/n591_ReadonlyArray"
        },
        "supportedFormats": {
          "$ref": "#/$defs/n592_ReadonlyArray"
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
    "n585_object": {
      "anyOf": [
        {
          "const": "none"
        },
        {
          "const": "optional"
        }
      ]
    },
    "n586_Readonly": {
      "type": "object",
      "properties": {
        "generation": {
          "$ref": "#/$defs/n587_ReadonlyArray"
        },
        "reference": {
          "$ref": "#/$defs/n587_ReadonlyArray"
        }
      },
      "required": [
        "generation",
        "reference"
      ],
      "additionalProperties": false
    },
    "n588_object": {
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
    "n587_ReadonlyArray": {
      "type": "array",
      "items": {
        "$ref": "#/$defs/n588_object"
      }
    },
    "n590_Readonly": {
      "type": "object",
      "properties": {
        "aspectRatio": {
          "$ref": "#/$defs/n403_Image2AspectRatio"
        },
        "resolutionTier": {
          "$ref": "#/$defs/n404_ImageResolutionTier"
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
    "n589_ReadonlyArray": {
      "type": "array",
      "items": {
        "$ref": "#/$defs/n590_Readonly"
      }
    },
    "n591_ReadonlyArray": {
      "type": "array",
      "items": {
        "$ref": "#/$defs/n262_object"
      }
    },
    "n592_ReadonlyArray": {
      "type": "array",
      "items": {
        "$ref": "#/$defs/n263_object"
      }
    },
    "n593_Readonly": {
      "type": "object",
      "properties": {
        "chat": {
          "$ref": "#/$defs/n581_RendererGenerationSurfaceAvailability"
        },
        "canvas": {
          "$ref": "#/$defs/n581_RendererGenerationSurfaceAvailability"
        }
      },
      "required": [
        "chat",
        "canvas"
      ],
      "additionalProperties": false
    },
    "n594_Readonly": {
      "type": "object",
      "properties": {
        "modelConfigId": {
          "type": "string"
        },
        "mediaKind": {
          "const": "video"
        },
        "display": {
          "$ref": "#/$defs/n595_Readonly"
        },
        "capabilities": {
          "$ref": "#/$defs/n596_Readonly"
        },
        "readiness": {
          "$ref": "#/$defs/n579_object"
        },
        "surfaces": {
          "$ref": "#/$defs/n634_Readonly"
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
    "n595_Readonly": {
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
    "n596_Readonly": {
      "type": "object",
      "properties": {
        "parameterPolicies": {
          "$ref": "#/$defs/n597_Readonly"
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
          "$ref": "#/$defs/n611_object"
        },
        "operations": {
          "$ref": "#/$defs/n618_Readonly"
        },
        "annotationEditing": {
          "type": "boolean"
        },
        "outputFormats": {
          "$ref": "#/$defs/n620_ReadonlyArray"
        },
        "inputRules": {
          "$ref": "#/$defs/n621___object"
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
          "$ref": "#/$defs/n630_ReadonlyArray"
        },
        "supportedRatios": {
          "$ref": "#/$defs/n632_ReadonlyArray"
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
    "n597_Readonly": {
      "type": "object",
      "properties": {
        "first_frame": {
          "$ref": "#/$defs/n598_Readonly"
        },
        "last_frame": {
          "$ref": "#/$defs/n598_Readonly"
        },
        "reference": {
          "$ref": "#/$defs/n598_Readonly"
        },
        "avatar": {
          "$ref": "#/$defs/n598_Readonly"
        },
        "text_only": {
          "$ref": "#/$defs/n598_Readonly"
        },
        "first_last_frame": {
          "$ref": "#/$defs/n598_Readonly"
        },
        "edit": {
          "$ref": "#/$defs/n598_Readonly"
        },
        "extend": {
          "$ref": "#/$defs/n598_Readonly"
        },
        "lip_sync": {
          "$ref": "#/$defs/n598_Readonly"
        },
        "motion_control": {
          "$ref": "#/$defs/n598_Readonly"
        }
      },
      "required": [],
      "additionalProperties": false
    },
    "n598_Readonly": {
      "type": "object",
      "properties": {
        "minimaxParameters": {
          "$ref": "#/$defs/n599_ReadonlyArray"
        },
        "videoAgentTemplates": {
          "$ref": "#/$defs/n601_ReadonlyArray"
        },
        "klingParameters": {
          "$ref": "#/$defs/n603_ReadonlyArray"
        },
        "klingAudioModes": {
          "$ref": "#/$defs/n605_ReadonlyArray"
        },
        "klingElementReferenceTypes": {
          "$ref": "#/$defs/n606_ReadonlyArray"
        },
        "promptSource": {
          "$ref": "#/$defs/n608_object"
        },
        "bailianParameters": {
          "$ref": "#/$defs/n609_ReadonlyArray"
        },
        "preferredInputLibrary": {
          "$ref": "#/$defs/n611_object"
        },
        "specializedParameters": {
          "$ref": "#/$defs/n612_ReadonlyArray"
        },
        "durationSource": {
          "$ref": "#/$defs/n614_object"
        },
        "resolutionSource": {
          "$ref": "#/$defs/n615_object"
        },
        "ratioSource": {
          "$ref": "#/$defs/n615_object"
        },
        "durationOptions": {
          "$ref": "#/$defs/n616_ReadonlyArray"
        },
        "resolutionOptions": {
          "$ref": "#/$defs/n617_ReadonlyArray"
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
    "n600_object": {
      "anyOf": [
        {
          "const": "promptExpansionMode"
        },
        {
          "const": "videoAgent"
        }
      ]
    },
    "n599_ReadonlyArray": {
      "type": "array",
      "items": {
        "$ref": "#/$defs/n600_object"
      }
    },
    "n602_Readonly": {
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
    "n601_ReadonlyArray": {
      "type": "array",
      "items": {
        "$ref": "#/$defs/n602_Readonly"
      }
    },
    "n604_object": {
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
    "n603_ReadonlyArray": {
      "type": "array",
      "items": {
        "$ref": "#/$defs/n604_object"
      }
    },
    "n605_ReadonlyArray": {
      "type": "array",
      "items": {
        "$ref": "#/$defs/n152_object"
      }
    },
    "n607_object": {
      "anyOf": [
        {
          "const": "image_refer"
        },
        {
          "const": "video_refer"
        }
      ]
    },
    "n606_ReadonlyArray": {
      "type": "array",
      "items": {
        "$ref": "#/$defs/n607_object"
      }
    },
    "n608_object": {
      "anyOf": [
        {
          "const": "user"
        },
        {
          "const": "none"
        }
      ]
    },
    "n610_object": {
      "anyOf": [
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
          "const": "style"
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
    "n609_ReadonlyArray": {
      "type": "array",
      "items": {
        "$ref": "#/$defs/n610_object"
      }
    },
    "n611_object": {
      "anyOf": [
        {
          "const": "public_url"
        },
        {
          "const": "local"
        }
      ]
    },
    "n613_object": {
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
    "n612_ReadonlyArray": {
      "type": "array",
      "items": {
        "$ref": "#/$defs/n613_object"
      }
    },
    "n614_object": {
      "anyOf": [
        {
          "const": "user"
        },
        {
          "const": "audio"
        },
        {
          "const": "video"
        },
        {
          "const": "provider"
        }
      ]
    },
    "n615_object": {
      "anyOf": [
        {
          "const": "user"
        },
        {
          "const": "source"
        }
      ]
    },
    "n616_ReadonlyArray": {
      "type": "array",
      "items": {
        "type": "number"
      }
    },
    "n617_ReadonlyArray": {
      "type": "array",
      "items": {
        "$ref": "#/$defs/n216_VideoResolution"
      }
    },
    "n618_Readonly": {
      "type": "object",
      "properties": {
        "first_frame": {
          "$ref": "#/$defs/n619_object"
        },
        "last_frame": {
          "$ref": "#/$defs/n619_object"
        },
        "reference": {
          "$ref": "#/$defs/n619_object"
        },
        "avatar": {
          "$ref": "#/$defs/n619_object"
        },
        "text_only": {
          "$ref": "#/$defs/n619_object"
        },
        "first_last_frame": {
          "$ref": "#/$defs/n619_object"
        },
        "edit": {
          "$ref": "#/$defs/n619_object"
        },
        "extend": {
          "$ref": "#/$defs/n619_object"
        },
        "lip_sync": {
          "$ref": "#/$defs/n619_object"
        },
        "motion_control": {
          "$ref": "#/$defs/n619_object"
        }
      },
      "required": [],
      "additionalProperties": false
    },
    "n619_object": {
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
    "n620_ReadonlyArray": {
      "type": "array",
      "items": {
        "$ref": "#/$defs/n197_object"
      }
    },
    "n621___object": {
      "type": "object",
      "properties": {
        "editDurationFollowsSource": {
          "type": "boolean"
        },
        "operationRatioFollowsSource": {
          "$ref": "#/$defs/n622___object"
        },
        "operationDurationPolicy": {
          "$ref": "#/$defs/n623___object"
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
          "$ref": "#/$defs/n627_object"
        },
        "videoMax": {
          "$ref": "#/$defs/n628_object"
        },
        "audioMax": {
          "$ref": "#/$defs/n628_object"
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
          "$ref": "#/$defs/n629_object"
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
    "n622___object": {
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
    "n623___object": {
      "type": "object",
      "properties": {
        "edit": {
          "$ref": "#/$defs/n624___object"
        },
        "extend": {
          "$ref": "#/$defs/n624___object"
        }
      },
      "required": [
        "edit",
        "extend"
      ],
      "additionalProperties": false
    },
    "n624___object": {
      "type": "object",
      "properties": {
        "inputOutputBudgetSeconds": {
          "type": "number"
        },
        "fixedValue": {
          "const": -1
        },
        "min": {
          "$ref": "#/$defs/n625_object"
        },
        "max": {
          "$ref": "#/$defs/n626_object"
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
    "n625_object": {
      "anyOf": [
        {
          "const": 4
        },
        {
          "const": 5
        },
        {
          "const": 2
        }
      ]
    },
    "n626_object": {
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
    "n627_object": {
      "anyOf": [
        {
          "const": 2
        },
        {
          "const": 9
        },
        {
          "const": 30
        },
        {
          "const": 10
        }
      ]
    },
    "n628_object": {
      "anyOf": [
        {
          "const": 0
        },
        {
          "const": 5
        },
        {
          "const": 3
        },
        {
          "const": 10
        }
      ]
    },
    "n629_object": {
      "anyOf": [
        {
          "const": 15
        },
        {
          "const": 30
        }
      ]
    },
    "n631_object": {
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
    "n630_ReadonlyArray": {
      "type": "array",
      "items": {
        "$ref": "#/$defs/n631_object"
      }
    },
    "n633_object": {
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
    "n632_ReadonlyArray": {
      "type": "array",
      "items": {
        "$ref": "#/$defs/n633_object"
      }
    },
    "n634_Readonly": {
      "type": "object",
      "properties": {
        "chat": {
          "$ref": "#/$defs/n581_RendererGenerationSurfaceAvailability"
        },
        "canvas": {
          "$ref": "#/$defs/n581_RendererGenerationSurfaceAvailability"
        }
      },
      "required": [
        "chat",
        "canvas"
      ],
      "additionalProperties": false
    },
    "n635_Readonly": {
      "type": "object",
      "properties": {
        "modelConfigId": {
          "type": "string"
        },
        "mediaKind": {
          "const": "audio"
        },
        "display": {
          "$ref": "#/$defs/n636_Readonly"
        },
        "capabilities": {
          "$ref": "#/$defs/n637_Readonly"
        },
        "readiness": {
          "$ref": "#/$defs/n579_object"
        },
        "surfaces": {
          "$ref": "#/$defs/n658_Readonly"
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
    "n636_Readonly": {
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
    "n637_Readonly": {
      "type": "object",
      "properties": {
        "audioIntent": {
          "$ref": "#/$defs/n638_object"
        },
        "promptReferenceMode": {
          "const": "ordered_audio_mentions"
        },
        "referencePolicy": {
          "$ref": "#/$defs/n639_AudioReferencePolicy"
        },
        "musicInputModes": {
          "$ref": "#/$defs/n645_ReadonlyArray"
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
          "$ref": "#/$defs/n646_Readonly"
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
    "n638_object": {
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
    "n639_AudioReferencePolicy": {
      "type": "object",
      "properties": {
        "acceptedMedia": {
          "$ref": "#/$defs/n640_Array"
        },
        "maxByMedia": {
          "$ref": "#/$defs/n642_Partial"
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
          "$ref": "#/$defs/n21_ReadonlyArray"
        },
        "minVideoDurationSeconds": {
          "type": "number"
        },
        "maxVideoDurationSeconds": {
          "type": "number"
        },
        "imageMimeTypes": {
          "$ref": "#/$defs/n401_Array"
        },
        "audioFormats": {
          "$ref": "#/$defs/n643_Array"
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
    "n641_AudioReferenceMedia": {
      "anyOf": [
        {
          "const": "audio"
        },
        {
          "const": "image"
        },
        {
          "const": "video"
        }
      ]
    },
    "n640_Array": {
      "type": "array",
      "items": {
        "$ref": "#/$defs/n641_AudioReferenceMedia"
      }
    },
    "n642_Partial": {
      "type": "object",
      "properties": {
        "audio": {
          "type": "number"
        },
        "image": {
          "type": "number"
        },
        "video": {
          "type": "number"
        }
      },
      "required": [],
      "additionalProperties": false
    },
    "n644_AudioFormat": {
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
    "n643_Array": {
      "type": "array",
      "items": {
        "$ref": "#/$defs/n644_AudioFormat"
      }
    },
    "n645_ReadonlyArray": {
      "type": "array",
      "items": {
        "$ref": "#/$defs/n136_object"
      }
    },
    "n646_Readonly": {
      "type": "object",
      "properties": {
        "modelConfigId": {
          "type": "string"
        },
        "schemaId": {
          "type": "string"
        },
        "controls": {
          "$ref": "#/$defs/n647_ReadonlyArray"
        },
        "legacyDisplayBindings": {
          "$ref": "#/$defs/n655_ReadonlyArray"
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
    "n649_Readonly": {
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
          "$ref": "#/$defs/n92_object"
        },
        "options": {
          "$ref": "#/$defs/n650_ReadonlyArray"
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
    "n651_Readonly": {
      "type": "object",
      "properties": {
        "value": {
          "$ref": "#/$defs/n92_object"
        },
        "label": {
          "type": "string"
        },
        "kind": {
          "$ref": "#/$defs/n652_object"
        }
      },
      "required": [
        "value",
        "label"
      ],
      "additionalProperties": false
    },
    "n652_object": {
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
    "n650_ReadonlyArray": {
      "type": "array",
      "items": {
        "$ref": "#/$defs/n651_Readonly"
      }
    },
    "n653_Readonly": {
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
    "n654_Readonly": {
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
    "n648_AudioParameterControlProjection": {
      "anyOf": [
        {
          "$ref": "#/$defs/n649_Readonly"
        },
        {
          "$ref": "#/$defs/n653_Readonly"
        },
        {
          "$ref": "#/$defs/n654_Readonly"
        }
      ]
    },
    "n647_ReadonlyArray": {
      "type": "array",
      "items": {
        "$ref": "#/$defs/n648_AudioParameterControlProjection"
      }
    },
    "n656_Readonly": {
      "type": "object",
      "properties": {
        "legacyField": {
          "$ref": "#/$defs/n657_AudioLegacyDisplayField"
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
    "n657_AudioLegacyDisplayField": {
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
    "n655_ReadonlyArray": {
      "type": "array",
      "items": {
        "$ref": "#/$defs/n656_Readonly"
      }
    },
    "n658_Readonly": {
      "type": "object",
      "properties": {
        "chat": {
          "$ref": "#/$defs/n581_RendererGenerationSurfaceAvailability"
        },
        "canvas": {
          "$ref": "#/$defs/n581_RendererGenerationSurfaceAvailability"
        }
      },
      "required": [
        "chat",
        "canvas"
      ],
      "additionalProperties": false
    },
    "n560_RendererGenerationRuntimeModelDto": {
      "anyOf": [
        {
          "$ref": "#/$defs/n561_Readonly"
        },
        {
          "$ref": "#/$defs/n582_Readonly"
        },
        {
          "$ref": "#/$defs/n594_Readonly"
        },
        {
          "$ref": "#/$defs/n635_Readonly"
        }
      ]
    },
    "n559_ReadonlyArray": {
      "type": "array",
      "items": {
        "$ref": "#/$defs/n560_RendererGenerationRuntimeModelDto"
      }
    },
    "n659_Readonly": {
      "type": "object",
      "properties": {
        "text": {
          "type": "string"
        },
        "audio": {
          "type": "string"
        },
        "image": {
          "type": "string"
        },
        "video": {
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
    "n661_Readonly": {
      "type": "object",
      "properties": {
        "modelConfigId": {
          "type": "string"
        },
        "mediaKind": {
          "$ref": "#/$defs/n662_MediaKind"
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
    "n662_MediaKind": {
      "anyOf": [
        {
          "const": "text"
        },
        {
          "const": "audio"
        },
        {
          "const": "image"
        },
        {
          "const": "video"
        }
      ]
    },
    "n660_ReadonlyArray": {
      "type": "array",
      "items": {
        "$ref": "#/$defs/n661_Readonly"
      }
    }
  }
} as const

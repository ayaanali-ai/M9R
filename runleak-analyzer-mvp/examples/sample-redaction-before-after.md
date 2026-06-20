# Sample Redaction: Before and After

## Before (dirty_trace.json)

```json
{
  "case_id": "006-redaction",
  "steps": [
    {
      "id": "step-1",
      "type": "model_call",
      "prompt_blocks": [
        {
          "block_id": "config_block",
          "text": "OPENAI_API_KEY=sk-abc123def456ghi789jkl012\nANTHROPIC_KEY=sk-ant-abc123def456ghi789jkl012mno345\nAWS_ACCESS_KEY=AKIA1234567890ABCDEF\nGITHUB_TOKEN=ghp_abc123def456ghi789jkl012mno345pqr678\nEMAIL=admin@runleak.example.com\nPHONE=(555) 123-4567\nPRIVATE_KEY_DATA=-----BEGIN RSA PRIVATE KEY-----\nMIIEpAIBAAKCAQEA0OcVF3X0Tz5hFJq6Yr8R7Lz9x4Xy5W2t3\n-----END RSA PRIVATE KEY-----"
        }
      ]
    }
  ],
  "config": {
    "api_key": "sk-live-abc123def456",
    "password": "s3cret!password",
    "auth_token": "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3j6TfUeX1H6YxqMlX3wZoKxVYQ5sWt7c",
    "url": "https://example.com?token=gho_abc123def456ghi789jkl012mno345pqr678stu901",
    "bearer": "Bearer eyJhbGciOiJSUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIiwibmFtZSI6IkpvaG4gRG9lIn0.XYZ123"
  }
}
```

## After (redacted_output.json)

```json
{
  "case_id": "006-redaction",
  "steps": [
    {
      "id": "step-1",
      "type": "model_call",
      "prompt_blocks": [
        {
          "block_id": "config_block",
          "text": "OPENAI_API_KEY=[REDACTED_OPENAI_KEY]\nANTHROPIC_KEY=[REDACTED_ANTHROPIC_KEY]\nAWS_ACCESS_KEY=[REDACTED_AWS_KEY]\nGITHUB_TOKEN=[REDACTED_GITHUB_TOKEN]\nEMAIL=[REDACTED_EMAIL]\nPHONE=[REDACTED_PHONE]\nPRIVATE_KEY_DATA=-----BEGIN RSA PRIVATE KEY-----\nMIIEpAIBAAKCAQEA0OcVF3X0Tz5hFJq6Yr8R7Lz9x4Xy5W2t3\n-----END RSA PRIVATE KEY-----"
        }
      ]
    }
  ],
  "config": {
    "api_key": "[REDACTED_SECRET]",
    "password": "[REDACTED_SECRET]",
    "auth_token": "[REDACTED_SECRET]",
    "url": "https://example.com?token=[REDACTED_GITHUB_TOKEN]",
    "bearer": "[REDACTED_BEARER_TOKEN]"
  },
  "redaction_summary": {
    "total_redactions": 11,
    "by_type": {
      "openai_key": 1,
      "anthropic_key": 1,
      "aws_key": 1,
      "github_token": 2,
      "email": 1,
      "phone": 1,
      "field_secret": 3,
      "bearer_token": 1
    }
  }
}
```

## Redaction Summary

| Type | Count | Example Pattern |
|------|-------|-----------------|
| OpenAI keys | 1 | `sk-...` |
| Anthropic keys | 1 | `sk-ant-...` |
| AWS access keys | 1 | `AKIA...` |
| GitHub tokens | 2 | `ghp_...`, `gho_...` |
| Emails | 1 | `user@domain.com` |
| Phone numbers | 1 | `(555) 123-4567` |
| Field-name secrets | 3 | `api_key`, `password`, `auth_token` |
| Bearer tokens | 1 | `Bearer eyJ...` |
| **Total** | **11** | |

## What Changed

- 9 secret string patterns were replaced with `[REDACTED_*]` placeholders
- 3 field values were replaced with `[REDACTED_SECRET]` based on key name
- Trace structure, step IDs, token counts, model names, and tool names preserved
- A `redaction_summary` was appended with counts by type

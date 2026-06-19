export interface SecretPattern {
  name: string;
  placeholder: string;
  regex: RegExp;
}

export const SECRET_PATTERNS: SecretPattern[] = [
  { name: "openai_key", placeholder: "[REDACTED_OPENAI_KEY]", regex: /sk-[A-Za-z0-9]{20,}/g },
  { name: "anthropic_key", placeholder: "[REDACTED_ANTHROPIC_KEY]", regex: /sk-ant-[A-Za-z0-9]{20,}/g },
  { name: "stripe_secret_key", placeholder: "[REDACTED_STRIPE_KEY]", regex: /(?:sk_live_|rk_live_|sk_test_|rk_test_)[A-Za-z0-9]{10,}/g },
  { name: "stripe_publishable_key", placeholder: "[REDACTED_STRIPE_KEY]", regex: /pk_live_[A-Za-z0-9]{10,}/g },
  { name: "supabase_key", placeholder: "[REDACTED_SUPABASE_KEY]", regex: /sbp_[A-Za-z0-9]{20,}/g },
  { name: "aws_key", placeholder: "[REDACTED_AWS_KEY]", regex: /AKIA[0-9A-Z]{16}/g },
  { name: "github_token", placeholder: "[REDACTED_GITHUB_TOKEN]", regex: /(?:ghp_|gho_|ghu_|ghs_|ghr_|github_pat_)[A-Za-z0-9_]{20,}/g },
  { name: "bearer_token", placeholder: "[REDACTED_BEARER_TOKEN]", regex: /Bearer\s+[A-Za-z0-9\-._~+/]{20,}/g },
  { name: "jwt", placeholder: "[REDACTED_JWT]", regex: /eyJ[A-Za-z0-9\-_]+\.eyJ[A-Za-z0-9\-_]+\.[A-Za-z0-9\-_]+/g },
  { name: "private_key", placeholder: "[REDACTED_PRIVATE_KEY]", regex: /-----BEGIN\s+(?:RSA|DSA|EC|OPENSSH|PRIVATE)\s+KEY-----[\s\S]*?-----END\s+(?:RSA|DSA|EC|OPENSSH|PRIVATE)\s+KEY-----/g },
  { name: "email", placeholder: "[REDACTED_EMAIL]", regex: /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g },
  { name: "phone", placeholder: "[REDACTED_PHONE]", regex: /(?:\+?\d{1,3}[-.\s]?)?\(?\d{3}\)?[-.\s]?\d{3}[-.\s]?\d{4}/g },
];

export const SECRET_KEY_NAMES = [
  "password", "passwd", "api_key", "apikey", "api-key",
  "secret", "secret_key", "secretkey",
  "token", "access_token", "auth_token",
  "authorization", "auth",
];

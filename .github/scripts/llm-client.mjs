/**
 * Zero-dependency OpenAI-compatible Chat Completions client.
 * Works with any standard OpenAI-compatible API endpoint configured via env/secrets.
 */

export function normalizeChatEndpoint(baseUrl) {
  const raw = (baseUrl || 'https://api.openai.com/v1').trim().replace(/\/+$/, '');
  if (raw.endsWith('/chat/completions')) {
    return raw;
  }
  return `${raw}/chat/completions`;
}

export function extractJsonObject(text) {
  if (typeof text !== 'string' || !text.trim()) {
    throw new Error('Empty LLM response; expected JSON.');
  }

  const trimmed = text.trim();

  // 1. Direct JSON parse
  try {
    return JSON.parse(trimmed);
  } catch {
    // continue
  }

  // 2. Fenced code block ```json ... ``` or ``` ... ```
  const fenceMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenceMatch) {
    try {
      return JSON.parse(fenceMatch[1].trim());
    } catch {
      // continue
    }
  }

  // 3. First balanced {...} block
  const start = trimmed.indexOf('{');
  const end = trimmed.lastIndexOf('}');
  if (start !== -1 && end > start) {
    return JSON.parse(trimmed.slice(start, end + 1));
  }

  throw new Error(`Unable to extract valid JSON object from response: ${trimmed.slice(0, 300)}`);
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function chatCompletion({
  baseUrl,
  apiKey,
  model,
  messages,
  tools,
  toolChoice,
  temperature = 0.2,
  maxTokens = 4096,
  retries = 3,
  timeoutMs = 120_000
}) {
  if (!apiKey) {
    throw new Error('Missing LLM API key (set LLM_API_KEY in GitHub Secrets).');
  }
  if (!model) {
    throw new Error('Missing LLM model name (set LLM_MODEL / LLM_DEV_MODEL / LLM_REVIEW_MODEL).');
  }

  const endpoint = normalizeChatEndpoint(baseUrl);
  const payload = {
    model,
    messages,
    temperature,
    max_tokens: maxTokens
  };

  if (Array.isArray(tools) && tools.length > 0) {
    payload.tools = tools;
    payload.tool_choice = toolChoice || 'auto';
  }

  let lastError = null;
  for (let attempt = 1; attempt <= retries; attempt++) {
    try {
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(timeoutMs)
      });

      const bodyText = await res.text();
      if (!res.ok) {
        const retryable = res.status === 429 || res.status >= 500;
        const snippet = bodyText.slice(0, 400);
        const err = new Error(`LLM request failed with HTTP ${res.status}: ${snippet}`);
        if (retryable && attempt < retries) {
          lastError = err;
          await sleep(1500 * attempt);
          continue;
        }
        throw err;
      }

      const data = JSON.parse(bodyText);
      const choice = data?.choices?.[0];
      if (!choice?.message) {
        throw new Error(
          `Malformed LLM response (missing choices[0].message): ${bodyText.slice(0, 300)}`
        );
      }
      return {
        message: choice.message,
        finishReason: choice.finish_reason || null,
        usage: data.usage || null
      };
    } catch (err) {
      lastError = err;
      if (attempt < retries && (err.name === 'TimeoutError' || err.name === 'TypeError')) {
        await sleep(1500 * attempt);
        continue;
      }
      throw err;
    }
  }

  throw lastError || new Error('LLM request failed after retries.');
}

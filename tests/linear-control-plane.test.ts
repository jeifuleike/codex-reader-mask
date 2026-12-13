import { describe, expect, it } from 'vitest';
import doc from '../docs/LINEAR_CONTROL_PLANE.md?raw';

function section(title: string): string {
  const start = doc.indexOf(`### ${title}`);
  if (start === -1) return '';
  const next = doc.indexOf('\n### ', start + 1);
  return doc.slice(start, next === -1 ? undefined : next);
}

describe('LINEAR_CONTROL_PLANE.md queue contract', () => {
  it('documents key rotation and least-privilege scoping', () => {
    expect(doc).toContain('Revoke');
    expect(doc).toContain('最小权限');
    expect(doc).toContain('lin_api_');
  });

  it('documents flock auto-release and stale-lock behaviour', () => {
    expect(doc).toContain('flock');
    expect(doc).toContain('自动释放');
    expect(doc).toContain('flock -n');
  });

  it('uses one canonical case-insensitive branch rule', () => {
    const rule = '^openhands/([A-Za-z][A-Za-z0-9]*-\\d+)$';
    expect(doc).toContain(rule);
    expect(doc).toContain('IGNORECASE');
    expect(doc).not.toMatch(/openhands\/p-2/);
  });

  it('hardens the systemd service with an explicit user', () => {
    const unit = section('4.5 最小可运行参考实现（需自行落地到 `/opt/openhands`）');
    expect(unit).toContain('User=openhands');
    expect(unit).toContain('NoNewPrivileges=true');
    expect(unit).toContain('ProtectSystem=strict');
  });

  it('treats GraphQL error payloads as failures', () => {
    expect(doc).toContain('payload.get("errors")');
    expect(doc).toContain('GraphQLError');
  });

  it('ships an HMAC-verified webhook receiver', () => {
    expect(doc).toContain('X-Hub-Signature-256');
    expect(doc).toContain('hmac.compare_digest');
    expect(doc).toContain('send_response(401)');
    expect(doc).toContain('verify_signature(raw');
    expect(doc).toContain('ThreadingHTTPServer');
  });

  it('defines crash recovery and idempotency rules', () => {
    expect(doc).toContain('queue-state.json');
    expect(doc).toContain('phase == "claimed"');
    expect(doc).toContain('人工恢复路径');
    expect(doc).toContain('issue_uuid');
  });

  it('documents the intentional branch reset semantics', () => {
    expect(doc).toContain('有意强制重置');
    expect(doc).toContain('checkout", "-B"');
  });

  it('defines issue_id before using it in code samples', () => {
    const code = doc.slice(doc.indexOf('**① `linear-queue.py`'));
    expect(code).toContain('issue_uuid, issue_id = claimed');
  });
});

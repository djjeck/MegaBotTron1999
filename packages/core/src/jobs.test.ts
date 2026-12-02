import { describe, expect, it } from 'vitest';
import { isJobError, JOB_ERROR_CODES, JobError } from './jobs.ts';

describe('job errors (D213)', () => {
  it('carries its stable code beside its message', () => {
    const e = new JobError('restarting', 'wait again');
    expect(e).toBeInstanceOf(Error);
    expect([e.name, e.code, e.message]).toEqual(['JobError', 'restarting', 'wait again']);
    expect(JOB_ERROR_CODES).toContain(e.code);
  });

  it('tells one by its name and code, not by its class', () => {
    expect(isJobError(new JobError('no-job', 'none'))).toBe(true);
    // One from another copy of the core: an Error named JobError, with a code.
    const copy = Object.assign(new Error('x'), { name: 'JobError', code: 'refused' });
    expect(isJobError(copy)).toBe(true);
    expect(isJobError(Object.assign(new Error('x'), { code: 'refused' }))).toBe(false);
    expect(isJobError(Object.assign(new Error('x'), { name: 'JobError' }))).toBe(false);
    expect(isJobError(new Error('plain'))).toBe(false);
    expect(isJobError('restarting')).toBe(false);
  });
});

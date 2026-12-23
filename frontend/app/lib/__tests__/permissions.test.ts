import { describe, expect, test } from 'vitest';
import {
  canManageProject,
  canManageWorkspace,
  canViewComments,
  getManageableProjects,
} from '../permissions';

describe('canManageProject (D2: project manager OR workspace owner/admin)', () => {
  test('project manager can manage', () => {
    expect(canManageProject('manager', 'member')).toBe(true);
  });

  test('project manager with no workspace role can manage', () => {
    expect(canManageProject('manager', null)).toBe(true);
    expect(canManageProject('manager', undefined)).toBe(true);
  });

  test('workspace owner can manage even without a project role', () => {
    expect(canManageProject(null, 'owner')).toBe(true);
    expect(canManageProject(undefined, 'owner')).toBe(true);
    expect(canManageProject('contributor', 'owner')).toBe(true);
  });

  test('workspace admin can manage even without a project role', () => {
    expect(canManageProject(null, 'admin')).toBe(true);
    expect(canManageProject(undefined, 'admin')).toBe(true);
    expect(canManageProject('viewer', 'admin')).toBe(true);
  });

  test('project contributor alone cannot manage', () => {
    expect(canManageProject('contributor', 'member')).toBe(false);
  });

  test('project viewer alone cannot manage', () => {
    expect(canManageProject('viewer', 'member')).toBe(false);
  });

  test('plain workspace member cannot manage', () => {
    expect(canManageProject(null, 'member')).toBe(false);
    expect(canManageProject(undefined, 'member')).toBe(false);
  });

  test('no roles at all cannot manage', () => {
    expect(canManageProject(null, null)).toBe(false);
    expect(canManageProject(undefined, undefined)).toBe(false);
  });

  test('workspace viewer cannot manage', () => {
    expect(canManageProject('manager', 'viewer')).toBe(true); // manager wins regardless
    expect(canManageProject(null, 'viewer')).toBe(false);
  });
});

describe('canViewComments (Permission Model v2, Task 5 — mirror of BE)', () => {
  test('project manager can view comments', () => {
    expect(canViewComments('manager', 'member')).toBe(true);
  });

  test('project contributor can view comments', () => {
    expect(canViewComments('contributor', null)).toBe(true);
    expect(canViewComments('contributor', undefined)).toBe(true);
  });

  test('workspace admin can view comments without a project role', () => {
    expect(canViewComments(null, 'admin')).toBe(true);
    expect(canViewComments(undefined, 'admin')).toBe(true);
    expect(canViewComments('viewer', 'admin')).toBe(true);
  });

  test('workspace owner can view comments without a project role', () => {
    expect(canViewComments(null, 'owner')).toBe(true);
    expect(canViewComments(undefined, 'owner')).toBe(true);
    expect(canViewComments('viewer', 'owner')).toBe(true);
  });

  test('plain workspace member without a project role cannot view comments', () => {
    expect(canViewComments(null, 'member')).toBe(false);
    expect(canViewComments(undefined, 'member')).toBe(false);
  });

  test('workspace viewer without a project role cannot view comments', () => {
    expect(canViewComments(null, 'viewer')).toBe(false);
  });

  test('project viewer alone cannot view comments', () => {
    expect(canViewComments('viewer', 'member')).toBe(false);
    expect(canViewComments('viewer', null)).toBe(false);
  });

  test('no roles at all cannot view comments', () => {
    expect(canViewComments(null, null)).toBe(false);
    expect(canViewComments(undefined, undefined)).toBe(false);
  });
});

describe('canManageWorkspace (Permission Model v2 Phase 2, R2 — mirror of BE create-project gate)', () => {
  test('workspace owner can create projects', () => {
    expect(canManageWorkspace('owner')).toBe(true);
  });

  test('workspace admin can create projects', () => {
    expect(canManageWorkspace('admin')).toBe(true);
  });

  test('plain workspace member cannot create projects', () => {
    expect(canManageWorkspace('member')).toBe(false);
  });

  test('missing workspace role cannot create projects', () => {
    expect(canManageWorkspace(null)).toBe(false);
    expect(canManageWorkspace(undefined)).toBe(false);
  });
});

describe('getManageableProjects (D2 delete listing — review fix #1)', () => {
  const me = 'me-1';

  const mkProject = (members: { user: string; role: string }[], id: string) =>
    ({
      _id: id,
      title: id,
      members,
    }) as never;

  test('workspace owner sees every project, even ones they are not a member of', () => {
    const projects = [
      mkProject([{ user: me, role: 'manager' }], 'p-managed'),
      mkProject([{ user: 'someone-else', role: 'manager' }], 'p-not-member'),
    ];

    const listed = getManageableProjects(projects, me, 'owner');
    expect(listed.map((p: { _id: string }) => p._id)).toEqual([
      'p-managed',
      'p-not-member',
    ]);
  });

  test('plain workspace member sees only the projects they manage', () => {
    const projects = [
      mkProject([{ user: me, role: 'manager' }], 'p-managed'),
      mkProject([{ user: me, role: 'contributor' }], 'p-contrib'),
      mkProject([{ user: 'someone-else', role: 'manager' }], 'p-others'),
    ];

    const listed = getManageableProjects(projects, me, 'member');
    expect(listed.map((p: { _id: string }) => p._id)).toEqual(['p-managed']);
  });

  test('workspace viewer with no project role sees nothing', () => {
    const projects = [mkProject([{ user: 'someone-else', role: 'manager' }], 'p-others')];

    expect(getManageableProjects(projects, me, 'viewer')).toEqual([]);
  });
});

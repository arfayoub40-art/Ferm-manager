/* Farm Manager RBAC UI gate. This is UI-level only; Firestore Rules must enforce access. */
(function(){
  const ROLE_PRESETS = {
    field: { label: 'المتابعة الميدانية', permissions: ['farmers','land_plots','orders','order_lines','field_visits','engineer_space','tracking','farmer_search','fertilizer_program','fertilizer_archive','pv_archive'] },
    files: { label: 'ملفات الشركة', permissions: ['farmer_files'] },
    warehouse: { label: 'مسؤول المخزن', permissions: ['dashboard','products','orders','order_lines','entries','exits','distributions','tracking'] },
    admin: { label: 'مدير الشركة', permissions: ['all'] }
  };
  const PAGE_ALIASES = { fertilizer_programs: 'fertilizer_archive', pv_records: 'pv_archive' };
  const ROLE_ALLOW = {
    field: new Set(ROLE_PRESETS.field.permissions),
    files: new Set(ROLE_PRESETS.files.permissions),
    warehouse: new Set(ROLE_PRESETS.warehouse.permissions),
    admin: new Set(['all'])
  };
  function can(section, role, permissions) {
    if (role === 'admin' || (Array.isArray(permissions) && permissions.includes('all'))) return true;
    const p = Array.isArray(permissions) ? permissions : (ROLE_PRESETS[role]?.permissions || []);
    const key = PAGE_ALIASES[section] || section;
    // A predefined role cannot be granted sections outside its role boundary by accident.
    if (ROLE_ALLOW[role] && !ROLE_ALLOW[role].has(section) && !ROLE_ALLOW[role].has(key)) return false;
    return p.includes('all') || p.includes(section) || p.includes(key);
  }
  window.FARM_RBAC = {
    ROLE_PRESETS, PAGE_ALIASES, roleLabel: r => ROLE_PRESETS[r]?.label || r,
    can, readonlyOrderRoles: ['warehouse']
  };
})();
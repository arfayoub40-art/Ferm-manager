/* Farm Manager RBAC UI gate. This is UI-level only; Firestore Rules must enforce access. */
(function(){
  const ROLE_PRESETS = {
    field: { label: 'المتابعة الميدانية', permissions: ['dashboard','farmers','land_plots','field_visits','engineer_space','tracking','farmer_search','fertilizer_program','fertilizer_archive','pv_archive'] },
    files: { label: 'ملفات الشركة', permissions: ['farmers','farmer_files'] },
    warehouse: { label: 'مسؤول المخزن', permissions: ['products','orders','order_lines','entries','exits','distributions','tracking'] },
    worker: { label: 'صلاحيات مخصصة', permissions: [] },
    admin: { label: 'مدير الشركة', permissions: ['all'] }
  };
  const PAGE_ALIASES = { fertilizer_programs: 'fertilizer_archive', pv_records: 'pv_archive' };
  function can(section, role, permissions) {
    if (role === 'admin') return true;
    const p = Array.isArray(permissions) ? permissions : (ROLE_PRESETS[role]?.permissions || []);
    const key = PAGE_ALIASES[section] || section;
    return p.includes('all') || p.includes(section) || p.includes(key);
  }
  window.FARM_RBAC = {
    ROLE_PRESETS, PAGE_ALIASES, roleLabel: r => ROLE_PRESETS[r]?.label || r,
    can, readonlyOrderRoles: ['warehouse']
  };
})();
import fs from 'node:fs';
import assert from 'node:assert/strict';
const html=fs.readFileSync(new URL('../www/index.html',import.meta.url),'utf8');
for(const needle of [
 'function downloadOfficeHtml','function exportRecordOffice','function exportObjectOffice',
 'label:\'PDF / طباعة السجل\'','label:\'تصدير Word\'','label:\'تصدير Excel\'',
 'id="adminExportWord"','id="adminExportExcel"','window.__farmAdminExportFormat',
 'data-pv-word','data-pv-excel','data-wheat-word','data-wheat-excel',
 'id="plotCardWord"','id="plotCardExcel"','data-doc="${esc(x.id)}"'
]) assert.ok(html.includes(needle),`missing export/share feature: ${needle}`);
assert.match(html,/application\/msword;charset=utf-8/,'Word-compatible export MIME must be configured');
assert.match(html,/application\/vnd\.ms-excel;charset=utf-8/,'Excel-compatible export MIME must be configured');
console.log('Universal PDF/Word/Excel export hooks: OK');

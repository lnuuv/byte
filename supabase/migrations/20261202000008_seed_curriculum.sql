-- BTEC AI — shared curriculum seed.
-- Unit numbers and Arabic titles are taken verbatim from the contents page of the
-- Pearson BTEC International Level 3 IT Student Book (Year 1, Arabic edition, 2025).
insert into public.subjects (code, name_en, name_ar)
values ('BTEC-IT-L3-INT', 'Pearson BTEC International Level 3 Information Technology',
        'شهادة Pearson BTEC International من المستوى 3 في تكنولوجيا المعلومات')
on conflict (code) do nothing;

insert into public.units (subject_id, unit_number, title_en, title_ar, level, qualification, source_note)
select s.id, u.n, u.en, u.ar, 'L3', 'Pearson BTEC International Level 3 IT',
       'Student Book Year 1 (Arabic edition) contents page'
from public.subjects s
cross join (values
  (1,  'Information Technology Systems – Strategy, Management and Infrastructure',
       'أنظمة تكنولوجيا المعلومات – الإستراتيجية والإدارة والبنية الأساسية'),
  (6,  'Website Development',                 'تطوير المواقع الإلكترونية'),
  (7,  'Mobile Apps Development',             'تطوير تطبيقات الأجهزة المحمولة'),
  (8,  'Computer Games Development',          'تطوير ألعاب الحاسوب'),
  (12, 'IT Technical Support and Management', 'الدعم الفني لتكنولوجيا المعلومات والإدارة')
) as u(n, en, ar)
where s.code = 'BTEC-IT-L3-INT'
on conflict do nothing;

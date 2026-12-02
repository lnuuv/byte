import { Router } from 'express';
import { authOf } from '../auth.js';
import { publicConfig } from '../config.js';
import { providerStatus } from '../ai/registry.js';
import { detectionStatus } from '../modules/detection/service.js';
import { fromDbError } from '../http/errors.js';
import { activeJobCount } from '../jobs.js';

export const publicRoutes = Router();
publicRoutes.get('/health', (_req, res) => {
  res.json({ status: 'ok', time: new Date().toISOString(), jobs: activeJobCount() });
});
publicRoutes.get('/public-config', (_req, res) => {
  res.json(publicConfig());
});

export const metaRoutes = Router();
metaRoutes.get('/meta', async (req, res) => {
  const { db, userId, email } = authOf(req);
  const [subjects, units, profile] = await Promise.all([
    db.from('subjects').select('id, code, name_en, name_ar').order('code'),
    db.from('units').select('id, subject_id, unit_number, title_en, title_ar, level, owner_id').order('unit_number'),
    db.from('profiles').select('display_name, institution, ui_language, ai_language, role, preferences').eq('id', userId).maybeSingle(),
  ]);
  if (subjects.error) throw fromDbError(subjects.error, 'subjects');
  if (units.error) throw fromDbError(units.error, 'units');
  res.json({
    user: { id: userId, email, profile: profile.data },
    subjects: subjects.data,
    units: units.data,
    ai: providerStatus(),
    detection: detectionStatus(),
  });
});

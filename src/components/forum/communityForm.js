import { z } from 'zod';

export const slugify = (value) =>
  String(value || '').toLowerCase().trim().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);

export const communitySchema = z.object({
  name: z.string().trim().min(3, 'Name must be at least 3 characters.').max(50, 'Name must be 50 characters or fewer.'),
  description: z.string().trim().max(500, 'Description must be 500 characters or fewer.').default(''),
  type: z.enum(['public', 'restricted']),
  rules: z.array(z.object({
    title: z.string().trim().min(1, 'Give the rule a title.').max(100, 'Keep the title under 100 characters.'),
    body: z.string().trim().max(500, 'Keep the rule under 500 characters.').default(''),
  })).max(10, 'At most 10 rules.'),
});

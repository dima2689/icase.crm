import { zodResolver } from '@hookform/resolvers/zod';
import type { FieldValues, Resolver } from 'react-hook-form';
import { z } from 'zod';

// These forms populate defaultValues and call reset with the parsed model.
// Zod also accepts partial legacy documents and numeric strings at the boundary.
// Keep the initialized field types for watch/getValues and run the entire schema on submit.
export function initializedResolver<Input extends FieldValues, Model extends Input>(
  schema: z.ZodType<Model, Input>,
): Resolver<Model> {
  const initialized = z.preprocess((fields: Model) => fields, schema);
  return zodResolver(initialized);
}

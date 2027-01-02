import type {
  ModuleApi,
  ModuleDefinition,
  ModuleEffectDefinition,
  ModuleObjectDefinition,
  ModuleReference,
} from "../modules/module-types";

/** Owned by a renderer runtime; preview and export share definitions, never GPU instances. */
export class ModuleRegistry {
  revision = 0;
  private definitions = new Map<string, { definition: ModuleDefinition; api: ModuleApi }>();
  register(id: string, definition: ModuleDefinition, api: ModuleApi) {
    if (this.definitions.has(id)) throw new Error(`Module already registered: ${id}`);
    this.definitions.set(id, { definition, api });
    this.revision++;
  }
  unregister(id: string) {
    if (this.definitions.delete(id)) this.revision++;
  }
  object(reference: ModuleReference): { definition: ModuleObjectDefinition; api: ModuleApi } | undefined {
    const entry = this.definitions.get(reference.moduleId);
    const definition = entry?.definition.objects?.find((item) => item.id === reference.exportId);
    return entry && definition ? { definition, api: entry.api } : undefined;
  }
  effect(reference: ModuleReference): { definition: ModuleEffectDefinition; api: ModuleApi } | undefined {
    const entry = this.definitions.get(reference.moduleId);
    const definition = entry?.definition.effects?.find((item) => item.id === reference.exportId);
    return entry && definition ? { definition, api: entry.api } : undefined;
  }
}

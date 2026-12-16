import { isRecord } from "../../lib/chatWsParseFields";
import type { Translate } from "../../i18n";

export type OmoConfigSchema = Record<string, unknown>;

export function titleFromKey(key: string): string {
  const words = key
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/[_-]+/g, " ")
    .trim()
    .split(/\s+/)
    .filter((word) => word.length > 0)
    .map((word, index) => (index === 0 ? word.charAt(0).toUpperCase() + word.slice(1) : word.toLowerCase()));
  return words.length > 0 ? words.join(" ") : key;
}

const OPTION_TYPE_LABEL_KEYS: Record<string, string> = {
  string: "omoConfig.option.text",
  number: "omoConfig.option.number",
  integer: "omoConfig.option.number",
  boolean: "omoConfig.option.boolean",
  array: "omoConfig.option.list",
  object: "omoConfig.option.object",
};

function optionBranchTitle(branch: Record<string, unknown>, t: Translate): string {
  if (typeof branch["const"] === "string" || typeof branch["const"] === "number") {
    return titleFromKey(String(branch["const"]));
  }
  const values = branch["enum"];
  if (Array.isArray(values) && values.length > 0) {
    return titleFromKey(String(values[0]));
  }
  const items = branch["items"];
  if (branch["type"] === "array" && isRecord(items)) {
    const mixed = Array.isArray(items["anyOf"]) || Array.isArray(items["oneOf"]);
    const item = t(mixed ? "omoConfig.option.mixed" : OPTION_TYPE_LABEL_KEYS[String(items["type"])] ?? "omoConfig.option.object");
    return t("omoConfig.option.listOf", { item });
  }
  const key = OPTION_TYPE_LABEL_KEYS[String(branch["type"])] ?? "omoConfig.option.object";
  return t(key);
}

function plainDescription(text: string): string {
  return text
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/\*\*(.+?)\*\*/g, "$1")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
}

function deriveDescription(schema: Record<string, unknown>): void {
  const markdown = schema["markdownDescription"];
  const source = typeof markdown === "string" ? markdown : schema["description"];
  if (typeof source !== "string") return;
  const plain = plainDescription(source);
  if (plain === "") delete schema["description"];
  else schema["description"] = plain;
}

export function deriveFieldLabels(schema: Record<string, unknown>, t: Translate): Record<string, unknown> {
  deriveDescription(schema);
  const branches = schema["oneOf"] ?? schema["anyOf"];
  if (Array.isArray(branches)) {
    schema["oneOf" in schema ? "oneOf" : "anyOf"] = branches.map((branch) => {
      if (!isRecord(branch)) return branch;
      const titled = typeof branch["title"] === "string" ? branch : { ...branch, title: optionBranchTitle(branch, t) };
      return deriveFieldLabels(titled, t);
    });
  }
  const allOf = schema["allOf"];
  if (Array.isArray(allOf)) {
    for (const branch of allOf) if (isRecord(branch)) deriveFieldLabels(branch, t);
  }
  for (const key of ["definitions", "$defs"]) {
    const definitions = schema[key];
    if (!isRecord(definitions)) continue;
    for (const definition of Object.values(definitions)) if (isRecord(definition)) deriveFieldLabels(definition, t);
  }
  const properties = schema["properties"];
  if (isRecord(properties)) {
    const keysByTitle = new Map<string, string[]>();
    for (const [key, property] of Object.entries(properties)) {
      if (!isRecord(property)) continue;
      if (typeof property["title"] !== "string") property["title"] = titleFromKey(key);
      const title = String(property["title"]);
      keysByTitle.set(title, [...(keysByTitle.get(title) ?? []), key]);
      deriveFieldLabels(property, t);
    }
    // Aliased keys (max_tokens and maxTokens) would otherwise render as two identical labels.
    for (const [title, keys] of keysByTitle) {
      if (keys.length < 2) continue;
      for (const key of keys) (properties[key] as Record<string, unknown>)["title"] = `${title} (${key})`;
    }
  }
  const additional = schema["additionalProperties"];
  if (isRecord(additional)) deriveFieldLabels(additional, t);
  const items = schema["items"];
  if (isRecord(items)) deriveFieldLabels(items, t);
  return schema;
}

export function schemaObject(value: unknown): OmoConfigSchema | null {
  return isRecord(value) ? value : null;
}

export interface OmoModelOption {
  readonly provider: string;
  readonly modelId: string;
  readonly name?: string;
  readonly reasoning?: boolean;
  readonly thinkingLevels?: readonly string[];
}

const FIELD_TRANSLATIONS = {
  "models.*.model": {
    title: "omoConfig.schema.providerModel.title",
    description: "omoConfig.schema.providerModel.description",
  },
  "categories.*.model": {
    title: "omoConfig.schema.modelAlias.title",
    description: "omoConfig.schema.modelAlias.description",
  },
  "categories.*.models": {
    title: "omoConfig.schema.modelCandidates.title",
    description: "omoConfig.schema.modelCandidates.categoryDescription",
  },
  "categories.*.fallback_models": {
    title: "omoConfig.schema.fallbackModels.title",
    description: "omoConfig.schema.fallbackModels.description",
  },
  "agents.*.model": {
    title: "omoConfig.schema.modelAlias.title",
    description: "omoConfig.schema.modelAlias.description",
  },
  "agents.*.models": {
    title: "omoConfig.schema.modelCandidates.title",
    description: "omoConfig.schema.modelCandidates.agentDescription",
  },
  "categories.*.models_distribution": {
    title: "omoConfig.schema.modelsDistribution.title",
    description: "omoConfig.schema.modelsDistribution.description",
  },
  "agents.*.models_distribution": {
    title: "omoConfig.schema.modelsDistribution.title",
    description: "omoConfig.schema.modelsDistribution.description",
  },
  "model_profiles.*.models": {
    title: "omoConfig.schema.modelAliases.title",
    description: "omoConfig.schema.modelAliases.profileDescription",
  },
  "models.*.reasoning": {
    title: "omoConfig.schema.reasoning.title",
    description: "omoConfig.schema.reasoning.description",
  },
  "models.*.reasoningEffort": {
    title: "omoConfig.schema.reasoning.effortTitle",
    description: "omoConfig.schema.reasoning.effortDescription",
  },
  "categories.*.reasoning": {
    title: "omoConfig.schema.reasoning.title",
    description: "omoConfig.schema.reasoning.aliasDescription",
  },
  "categories.*.reasoningEffort": {
    title: "omoConfig.schema.reasoning.effortTitle",
    description: "omoConfig.schema.reasoning.aliasEffortDescription",
  },
  "agents.*.reasoning": {
    title: "omoConfig.schema.reasoning.title",
    description: "omoConfig.schema.reasoning.aliasDescription",
  },
  "agents.*.reasoningEffort": {
    title: "omoConfig.schema.reasoning.effortTitle",
    description: "omoConfig.schema.reasoning.aliasEffortDescription",
  },
  "categories.*.models[].reasoning": {
    title: "omoConfig.schema.reasoning.title",
    description: "omoConfig.schema.reasoning.description",
  },
  "categories.*.models[].reasoningEffort": {
    title: "omoConfig.schema.reasoning.effortTitle",
    description: "omoConfig.schema.reasoning.effortDescription",
  },
  "agents.*.models[].reasoning": {
    title: "omoConfig.schema.reasoning.title",
    description: "omoConfig.schema.reasoning.description",
  },
  "agents.*.models[].reasoningEffort": {
    title: "omoConfig.schema.reasoning.effortTitle",
    description: "omoConfig.schema.reasoning.effortDescription",
  },
  "model_profiles.*.models[].reasoning": {
    title: "omoConfig.schema.reasoning.title",
    description: "omoConfig.schema.reasoning.description",
  },
  "model_profiles.*.models[].reasoningEffort": {
    title: "omoConfig.schema.reasoning.effortTitle",
    description: "omoConfig.schema.reasoning.effortDescription",
  },
} as const;

type FieldPath = keyof typeof FIELD_TRANSLATIONS;
type ModelCollection = "categories" | "agents" | "model_profiles";

const MODEL_COLLECTION_PATHS = {
  categories: {
    models: "categories.*.models",
    reasoning: "categories.*.models[].reasoning",
    reasoningEffort: "categories.*.models[].reasoningEffort",
  },
  agents: {
    models: "agents.*.models",
    reasoning: "agents.*.models[].reasoning",
    reasoningEffort: "agents.*.models[].reasoningEffort",
  },
  model_profiles: {
    models: "model_profiles.*.models",
    reasoning: "model_profiles.*.models[].reasoning",
    reasoningEffort: "model_profiles.*.models[].reasoningEffort",
  },
} as const satisfies Record<ModelCollection, {
  readonly models: FieldPath;
  readonly reasoning: FieldPath;
  readonly reasoningEffort: FieldPath;
}>;

interface ModelAlias {
  readonly name: string;
  readonly model: OmoModelOption | undefined;
}

function recordAt(value: unknown, ...keys: readonly string[]): Record<string, unknown> | null {
  let current = value;
  for (const key of keys) {
    if (!isRecord(current)) return null;
    current = current[key];
  }
  return isRecord(current) ? current : null;
}

function localizedCopy(path: FieldPath, t: Translate): { readonly title: string; readonly description: string } {
  const keys = FIELD_TRANSLATIONS[path];
  return { title: t(keys.title), description: t(keys.description) };
}

function providerModelChoices(
  models: readonly OmoModelOption[],
  t: Translate,
): readonly Record<string, string>[] {
  return models.map((model) => {
    const value = `${model.provider}/${model.modelId}`;
    return {
      const: value,
      title: t("omoConfig.schema.providerModel.optionTitle", { name: model.name ?? model.modelId, id: value }),
      description: t("omoConfig.schema.providerModel.optionDescription", { provider: model.provider }),
    };
  });
}

function modelIdOf(model: OmoModelOption): string {
  return `${model.provider}/${model.modelId}`;
}

function modelAliases(
  config: Record<string, unknown>,
  models: readonly OmoModelOption[],
): readonly ModelAlias[] {
  const definitions = recordAt(config, "models");
  if (definitions === null) return [];

  return Object.entries(definitions).map(([name, definition]) => {
    const modelId = isRecord(definition) && typeof definition["model"] === "string"
      ? definition["model"]
      : undefined;
    return { name, model: models.find((model) => modelIdOf(model) === modelId) };
  });
}

function aliasChoices(aliases: readonly ModelAlias[], t: Translate): readonly Record<string, string>[] {
  return aliases.map(({ name, model }) => ({
    const: name,
    title: name,
    description: model === undefined
      ? t("omoConfig.schema.modelAlias.optionDescription")
      : t("omoConfig.schema.modelAlias.optionForModel", { model: modelIdOf(model) }),
  }));
}

function withChoices(
  schema: Record<string, unknown>,
  path: FieldPath,
  choices: readonly Record<string, string>[],
  t: Translate,
): Record<string, unknown> {
  return { ...schema, ...localizedCopy(path, t), oneOf: choices };
}

function reasoningFields(
  model: OmoModelOption | undefined,
  reasoningPath: FieldPath,
  effortPath: FieldPath,
  t: Translate,
): Record<string, unknown> {
  if (model?.reasoning !== true) return {};
  const levels = model.thinkingLevels !== undefined && model.thinkingLevels.length > 0
    ? model.thinkingLevels
    : undefined;

  const reasoning: Record<string, unknown> = {
    type: "string",
    ...localizedCopy(reasoningPath, t),
  };
  const effort: Record<string, unknown> = {
    type: "string",
    ...localizedCopy(effortPath, t),
  };
  if (levels !== undefined) {
    reasoning["enum"] = levels;
    effort["enum"] = levels;
  }
  return { reasoning, reasoningEffort: effort };
}

function setModelDependency(
  target: Record<string, unknown>,
  properties: Record<string, unknown>,
  choices: readonly { readonly value: string; readonly model: OmoModelOption | undefined }[],
  reasoningPath: FieldPath,
  effortPath: FieldPath,
  t: Translate,
): void {
  delete properties["reasoning"];
  delete properties["reasoningEffort"];
  if (choices.length === 0) return;

  const branches = choices.map(({ value, model }) => ({
    properties: {
      model: { enum: [value] },
      ...reasoningFields(model, reasoningPath, effortPath, t),
    },
  }));
  const dependencies = recordAt(target, "dependencies") ?? {};
  dependencies["model"] = { oneOf: branches };
  target["dependencies"] = dependencies;
}

function setChoices(
  root: Record<string, unknown>,
  parentPath: readonly string[],
  key: string,
  path: FieldPath,
  choices: readonly Record<string, string>[],
  t: Translate,
): void {
  const parent = recordAt(root, ...parentPath);
  const field = parent?.[key];
  if (parent === null || !isRecord(field)) return;
  parent[key] = withChoices(field, path, choices, t);
}

function addItemChoices(
  field: unknown,
  path: FieldPath,
  aliases: readonly ModelAlias[],
  t: Translate,
  collectionPaths?: (typeof MODEL_COLLECTION_PATHS)[ModelCollection],
): Record<string, unknown> | null {
  if (!isRecord(field) || field["type"] !== "array" || !isRecord(field["items"])) return null;
  const choices = aliasChoices(aliases, t);
  const items = field["items"];
  if (items["type"] === "string") {
    return {
      ...field,
      ...localizedCopy(path, t),
      items: withChoices(items, path, choices, t),
    };
  }
  const variants = items["anyOf"];
  if (!Array.isArray(variants)) return null;
  const nextVariants = variants.map((variant) => {
    if (!isRecord(variant)) return variant;
    if (variant["type"] === "string") return withChoices(variant, path, choices, t);
    const properties = variant["properties"];
    if (!isRecord(properties) || !isRecord(properties["model"])) return variant;
    const nextProperties = {
      ...properties,
      model: withChoices(properties["model"], path, choices, t),
    };
    const nextVariant = { ...variant, properties: nextProperties };
    if (collectionPaths !== undefined) {
      const target = { ...nextVariant };
      setModelDependency(
        target,
        nextProperties,
        aliases.map(({ name, model }) => ({ value: name, model })),
        collectionPaths.reasoning,
        collectionPaths.reasoningEffort,
        t,
      );
      return target;
    }
    return nextVariant;
  });
  return {
    ...field,
    ...localizedCopy(path, t),
    items: { ...items, anyOf: nextVariants },
  };
}

function augmentModelReferences(
  schema: Record<string, unknown>,
  config: Record<string, unknown>,
  models: readonly OmoModelOption[],
  t: Translate,
): void {
  const aliases = modelAliases(config, models);
  if (aliases.length === 0) {
    for (const collection of ["categories", "agents"] as const) {
      const item = recordAt(schema, "properties", collection, "additionalProperties");
      const properties = recordAt(item, "properties");
      if (item !== null && properties !== null) {
        setModelDependency(
          item,
          properties,
          [],
          collection === "categories" ? "categories.*.reasoning" : "agents.*.reasoning",
          collection === "categories" ? "categories.*.reasoningEffort" : "agents.*.reasoningEffort",
          t,
        );
      }
    }
    return;
  }
  const choices = aliasChoices(aliases, t);

  for (const collection of ["categories", "agents"] as const) {
    const collectionSchema = recordAt(schema, "properties", collection);
    const item = collectionSchema?.["additionalProperties"];
    const properties = isRecord(item) && isRecord(item["properties"]) ? item["properties"] : null;
    if (properties === null) continue;

    setChoices(
      schema,
      ["properties", collection, "additionalProperties", "properties"],
      "model",
      collection === "categories" ? "categories.*.model" : "agents.*.model",
      choices,
      t,
    );
    if (isRecord(item)) {
      setModelDependency(
        item,
        properties,
        aliases.map(({ name, model }) => ({ value: name, model })),
        `${collection}.*.reasoning`,
        `${collection}.*.reasoningEffort`,
        t,
      );
    }
    const modelFields = collection === "categories" ? ["models", "fallback_models"] as const : ["models"] as const;
    for (const fieldName of modelFields) {
      const field = properties[fieldName];
      if (!isRecord(field)) continue;
      if (collection === "categories" && fieldName === "fallback_models") {
        properties[fieldName] = addItemChoices(field, "categories.*.fallback_models", aliases, t) ?? field;
        continue;
      }
      properties[fieldName] = addItemChoices(
        field,
        collection === "categories" ? "categories.*.models" : "agents.*.models",
        aliases,
        t,
        MODEL_COLLECTION_PATHS[collection],
      ) ?? field;
    }
    const distribution = recordAt(properties, "models_distribution");
    if (distribution !== null && isRecord(distribution["propertyNames"])) {
      const path = collection === "categories"
        ? "categories.*.models_distribution"
        : "agents.*.models_distribution";
      properties["models_distribution"] = {
        ...distribution,
        ...localizedCopy(path, t),
        propertyNames: {
          ...distribution["propertyNames"],
        enum: choices.map((choice) => choice["const"]),
        },
      };
    }
  }

  const profiles = recordAt(schema, "properties", "model_profiles", "additionalProperties", "properties");
  if (profiles !== null && isRecord(profiles["models"])) {
    profiles["models"] = addItemChoices(
      profiles["models"],
      "model_profiles.*.models",
      aliases,
      t,
      MODEL_COLLECTION_PATHS["model_profiles"],
    ) ?? profiles["models"];
  }
}

export function augmentOmoConfigSchema(
  schema: unknown,
  models: readonly OmoModelOption[],
  config: Record<string, unknown>,
  t: Translate,
): OmoConfigSchema | null {
  const base = schemaObject(schema);
  if (base === null) return null;
  const augmented = structuredClone(base);

  const modelEntry = recordAt(augmented, "properties", "models", "additionalProperties");
  const modelEntryProperties = recordAt(augmented, "properties", "models", "additionalProperties", "properties");
  if (modelEntry !== null && modelEntryProperties !== null) {
    setModelDependency(
      modelEntry,
      modelEntryProperties,
      models.map((model) => ({ value: modelIdOf(model), model })),
      "models.*.reasoning",
      "models.*.reasoningEffort",
      t,
    );
  }

  if (models.length > 0) {
    const modelField = recordAt(augmented, "properties", "models", "additionalProperties", "properties", "model");
    const modelProperties = recordAt(augmented, "properties", "models", "additionalProperties", "properties");
    if (modelField !== null && modelProperties !== null) {
      modelProperties["model"] = withChoices(
        modelField,
        "models.*.model",
        providerModelChoices(models, t),
        t,
      );
    }
  }

  augmentModelReferences(augmented, config, models, t);
  return augmented;
}

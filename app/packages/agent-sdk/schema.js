const TYPE_CHECKS = {
  object: (value) => value !== null && typeof value === 'object' && !Array.isArray(value),
  array: Array.isArray,
  string: (value) => typeof value === 'string',
  number: (value) => typeof value === 'number' && Number.isFinite(value),
  integer: Number.isInteger,
  boolean: (value) => typeof value === 'boolean',
  null: (value) => value === null,
};

function validateSchema(schema, value, location = '$') {
  if (!schema || typeof schema !== 'object') return [];
  const errors = [];
  if (schema.type && TYPE_CHECKS[schema.type] && !TYPE_CHECKS[schema.type](value)) {
    return [`${location} 应为 ${schema.type}`];
  }
  if (Array.isArray(schema.enum) && !schema.enum.includes(value)) errors.push(`${location} 不在允许值范围内`);
  if (schema.type === 'object' && value && typeof value === 'object' && !Array.isArray(value)) {
    for (const key of schema.required || []) if (!(key in value)) errors.push(`${location}.${key} 为必填项`);
    for (const [key, child] of Object.entries(schema.properties || {})) {
      if (key in value) errors.push(...validateSchema(child, value[key], `${location}.${key}`));
    }
    if (schema.additionalProperties === false) {
      const known = new Set(Object.keys(schema.properties || {}));
      for (const key of Object.keys(value)) if (!known.has(key)) errors.push(`${location}.${key} 不允许出现`);
    }
  }
  if (schema.type === 'array' && Array.isArray(value)) {
    if (schema.minItems != null && value.length < schema.minItems) errors.push(`${location} 至少需要 ${schema.minItems} 项`);
    if (schema.maxItems != null && value.length > schema.maxItems) errors.push(`${location} 最多允许 ${schema.maxItems} 项`);
    value.forEach((item, index) => errors.push(...validateSchema(schema.items, item, `${location}[${index}]`)));
  }
  if (schema.type === 'string' && typeof value === 'string') {
    if (schema.minLength != null && value.length < schema.minLength) errors.push(`${location} 长度不能小于 ${schema.minLength}`);
    if (schema.maxLength != null && value.length > schema.maxLength) errors.push(`${location} 长度不能大于 ${schema.maxLength}`);
    if (schema.pattern && !(new RegExp(schema.pattern).test(value))) errors.push(`${location} 格式不正确`);
  }
  return errors;
}

module.exports = { validateSchema };

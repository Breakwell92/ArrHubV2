import { STATUS_CODES } from 'node:http';
import { z } from 'zod';
import * as domain from '../domain/index.js';
import * as api from './index.js';

type Json = Record<string, unknown>;

const description = `Every screen, the desktop app and the MCP server use this API.

**Signing in.** \`POST /api/session\` and \`POST /api/invites/accept\` set a cookie that scripts can't read, and every later request carries it. A program can send \`Authorization: Bearer <admin token>\` instead. Neither goes in a URL, where logs and browser history would keep it. A \`<video>\` tag and a download link can't send a header, or may be opened in another app, so ask for links with \`POST /api/files/{fileId}/links\`. Each link carries a signature for one file and one device that soon expires.

**Events.** \`GET /api/events\` is a server-sent event stream. Read it with \`fetch\`, because the browser's \`EventSource\` can't send the Authorization header. Each event is JSON with a \`type\`. The server first sends its current event id, then events with ids of their own, and a comment at least every 15 seconds. Reconnect with the last id in \`Last-Event-ID\` to get what was missed. If the server can't replay it, it sends a \`resync\` event: fetch again whatever is on screen. Ids have no other meaning.

**Lists.** Every list takes \`page\` (from 1), \`pageSize\` (up to 200) and \`sort\` (a field, or \`-field\` for descending), and returns \`items\` and the \`total\` over all pages. Other parameters filter. Repeat one to match any of its values.

**Changes.** A \`PATCH\` body works like JSON Merge Patch (RFC 7396): left out means unchanged, null clears, objects merge, and arrays are replaced.

**Secrets.** Passwords and keys are only ever sent to the server. Responses say whether one is stored with a \`has...\` flag. Leave a secret out to keep it, or send null to clear it. A stored secret only goes to the address it was saved for: saving or testing a different host, port or scheme without sending the secret again is a 400.

**Errors.** Every error is a problem details object (RFC 9457). \`type\` is \`about:blank\` when the status says it all.`;

const security = { device: [{ session: [] }, { adminToken: [] }], signed: [], none: [] };

/** Turns a schema map into one JSON Schema each. References point at the shared components. */
const toJsonSchemas = (schemas: ReadonlyMap<string, z.ZodType>, io: 'input' | 'output') => {
  const registry = z.registry<{ id: string }>();
  for (const [id, schema] of schemas) registry.add(schema, { id });
  return z.toJSONSchema(registry, {
    io,
    uri: (id) => `#/components/schemas/${id}`,
    override: ({ zodSchema, jsonSchema }) => {
      if (zodSchema === api.SecretSchema) jsonSchema.writeOnly = true;
    },
  }).schemas;
};

/** Every exported schema is a component, named after its export without the Schema suffix. */
const namedSchemas = (): Map<string, z.ZodType> => {
  const named = new Map<string, z.ZodType>();
  for (const [name, value] of Object.entries({ ...domain, ...api })) {
    if (value instanceof z.ZodType) named.set(name.replace(/Schema$/, ''), value);
  }
  return named;
};

/** Builds the OpenAPI 3.1 document, whose schemas are plain JSON Schema draft 2020-12. */
export const buildOpenApi = () => {
  const components = namedSchemas();
  const names = new Map([...components].map(([name, schema]) => [schema, name]));

  // Each schema a route uses, under a key of its own unless it is a component already.
  const inline = { input: new Map(components), output: new Map(components) };
  const keys = new Map<z.ZodType, string>();
  const use = (schema: z.ZodType, io: 'input' | 'output') => {
    if (names.has(schema)) return;
    const key = keys.get(schema) ?? `inline${String(keys.size)}`;
    keys.set(schema, key);
    inline[io].set(key, schema);
  };
  const routes = Object.entries(api.routes).flatMap(([group, entries]) =>
    Object.entries<api.Route>(entries).map(([name, route]) => ({ group, name, route })),
  );
  const bodyOf = (response: api.Route['responses'][number]) =>
    response === null
      ? undefined
      : response instanceof z.ZodType
        ? { contentType: 'application/json', schema: response }
        : response;

  for (const { route } of routes) {
    for (const schema of [route.params, route.query, route.body]) if (schema) use(schema, 'input');
    for (const response of Object.values(route.responses)) {
      const schema = bodyOf(response)?.schema;
      if (schema) use(schema, 'output');
    }
  }
  const generated = {
    input: toJsonSchemas(inline.input, 'input'),
    output: toJsonSchemas(inline.output, 'output'),
  };

  const schemaFor = (schema: z.ZodType, io: 'input' | 'output'): Json => {
    const name = names.get(schema);
    if (name !== undefined) return { $ref: `#/components/schemas/${name}` };
    return clean(generated[io][keys.get(schema) ?? '']);
  };
  const parameters = (route: api.Route) =>
    (['params', 'query'] as const).flatMap((place) => {
      const schema = route[place];
      if (!schema) return [];
      const { properties = {}, required = [] } = schemaFor(schema, 'input') as {
        properties?: Json;
        required?: string[];
      };
      return Object.entries(properties).map(([name, property]) => ({
        name,
        in: place === 'params' ? 'path' : 'query',
        ...(required.includes(name) && { required: true }),
        schema: property,
      }));
    });

  const paths: Record<string, Json> = {};
  for (const { group, name, route } of routes) {
    const path = route.path.replace(/:(\w+)/g, '{$1}');
    const responses: Json = {};
    for (const [status, response] of Object.entries(route.responses)) {
      const body = bodyOf(response);
      responses[status] = {
        description: STATUS_CODES[status],
        ...(body && {
          content: {
            [body.contentType]: body.schema ? { schema: schemaFor(body.schema, 'output') } : {},
          },
        }),
      };
    }
    for (const status of api.errorStatuses(route)) {
      responses[status] = {
        description: STATUS_CODES[status],
        content: { 'application/problem+json': { schema: schemaFor(api.ProblemSchema, 'output') } },
      };
    }
    (paths[path] ??= {})[route.method.toLowerCase()] = {
      operationId: `${group}.${name}`,
      tags: [group],
      summary: route.summary,
      security: security[route.auth],
      parameters: [
        ...parameters(route),
        ...(route === api.routes.events.stream
          ? [{ name: 'Last-Event-ID', in: 'header', schema: { type: 'string' } }]
          : []),
      ],
      ...(route.body && {
        requestBody: {
          required: true,
          content: { 'application/json': { schema: schemaFor(route.body, 'input') } },
        },
      }),
      responses,
    };
  }

  // Keep only the components something refers to.
  const used = new Map<string, Json>();
  const collect = (value: unknown) => {
    for (const [, name = ''] of JSON.stringify(value).matchAll(
      /"#\/components\/schemas\/(\w+)"/g,
    )) {
      if (used.has(name)) continue;
      const input = clean(generated.input[name]);
      const output = clean(generated.output[name]);
      // One component serves requests and responses, so a default or transform can't be in one.
      if (JSON.stringify(input) !== JSON.stringify(output)) {
        throw new Error(`${name} reads and writes different JSON, so it can't be a component`);
      }
      used.set(name, output);
      collect(output);
    }
  };
  collect(paths);

  return {
    openapi: '3.1.0',
    info: { title: 'ArrHub', version: '2', description },
    paths,
    components: {
      securitySchemes: {
        session: { type: 'apiKey', in: 'cookie', name: 'arrhub_session' },
        adminToken: { type: 'http', scheme: 'bearer' },
      },
      schemas: Object.fromEntries([...used].sort(([a], [b]) => (a < b ? -1 : 1))),
    },
  };
};

/** Drops what only matters to a schema that stands alone. */
const clean = (schema: object | undefined): Json => {
  return Object.fromEntries(
    Object.entries(schema ?? {}).filter(([key]) => key !== '$schema' && key !== '$id'),
  );
};

/** The exact contents of the committed openapi.json. */
export const renderOpenApi = (): string => `${JSON.stringify(buildOpenApi(), null, 2)}\n`;

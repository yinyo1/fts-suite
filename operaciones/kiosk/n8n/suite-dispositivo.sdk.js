// auth/suite-dispositivo (fts-chats#28) · sesión de equipo: registrar | renovar | listar | aprobar | revocar.
// JWT de 1 h + refresh que rota (chats.dispositivo_api, migración chats_0016). Nunca acepta sin token salvo «renovar».
// Las ejecuciones NO se guardan (la fila de suite_usuarios trae hash y sal): tras crear, setWorkflowSettings saveData* = none.
// Generador: node operaciones/kiosk/n8n/armar-sdk.js suite-dispositivo
import { workflow, node, trigger, ifElse } from '@n8n/workflow-sdk';
const ORIGENES = 'https://yinyo1.github.io,https://suite.fulltechnologysystems.com,https://fts-suite.pages.dev';
const webhook = trigger({ type: 'n8n-nodes-base.webhook', version: 2.1, config: { name: 'Webhook', parameters: { httpMethod: 'POST', path: 'auth/suite-dispositivo', responseMode: 'responseNode', options: { allowedOrigins: ORIGENES } } } });
const secreto = node({ type: 'n8n-nodes-base.set', version: 3.4, config: { name: 'Set - secreto', parameters: { mode: 'manual', includeOtherFields: false, assignments: { assignments: [{ id: 's1', name: 'secreto', type: 'string', value: '={{ $env.SUITE_JWT_SECRET }}' }] }, options: {} } } });
const verificar = node({ type: 'n8n-nodes-base.code', version: 2, config: { name: 'Code - Verificar', parameters: { jsCode: __VERIFICAR__ } } });
const siOk = ifElse({ version: 2.2, config: { name: 'IF - ok', parameters: { conditions: { options: { caseSensitive: true, leftValue: '', typeValidation: 'loose' }, conditions: [{ leftValue: '={{ $json.ok }}', operator: { type: 'boolean', operation: 'true', singleValue: true } }], combinator: 'and' } } } });
const pg = node({ type: 'n8n-nodes-base.postgres', version: 2.6, config: { name: 'Postgres - chats.dispositivo_api', executeOnce: true, alwaysOutputData: true, parameters: { operation: 'executeQuery', query: 'SELECT chats.dispositivo_api($1::jsonb) AS r', options: { queryReplacement: '={{ [JSON.stringify($json.req || {})] }}' } }, credentials: { postgres: { id: 'crHTEBka0tL9M886', name: 'fts-suite-db chats_web' } } } });
const base = node({ type: 'n8n-nodes-base.code', version: 2, config: { name: 'Code - Tras base', parameters: { jsCode: __BASE__ } } });
const siFirmar = ifElse({ version: 2.2, config: { name: 'IF - firmar?', parameters: { conditions: { options: { caseSensitive: true, leftValue: '', typeValidation: 'loose' }, conditions: [{ leftValue: '={{ $json.firmar }}', operator: { type: 'boolean', operation: 'true', singleValue: true } }], combinator: 'and' } } } });
const filas = node({ type: 'n8n-nodes-base.dataTable', version: 1.1, config: { name: 'Data Table - suite_usuarios', executeOnce: true, alwaysOutputData: true, parameters: { resource: 'row', operation: 'get', dataTableId: { __rl: true, mode: 'id', value: 'YWCP0KoVmgxX2RzL', cachedResultName: 'suite_usuarios' }, returnAll: true } } });
const firmar = node({ type: 'n8n-nodes-base.code', version: 2, config: { name: 'Code - Firmar', parameters: { jsCode: __FIRMAR__ } } });
const respond = node({ type: 'n8n-nodes-base.respondToWebhook', version: 1.5, config: { name: 'Respond', parameters: { respondWith: 'json', responseBody: '={{ JSON.stringify($json) }}', options: { responseCode: '={{ $json._http || 200 }}' } } } });
export default workflow('suite-dispositivo', 'auth/suite-dispositivo')
  .add(webhook).to(secreto).to(verificar).to(siOk.onTrue(pg.to(base.to(siFirmar.onTrue(filas.to(firmar.to(respond))).onFalse(respond)))).onFalse(respond));

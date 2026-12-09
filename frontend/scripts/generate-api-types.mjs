import { execSync } from 'node:child_process'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const thisDir = dirname(fileURLToPath(import.meta.url))
const frontendDir = resolve(thisDir, '..')
const openapiPath = resolve(frontendDir, 'src/api/openapi.json')
const outputPath = resolve(frontendDir, 'src/api/generated.ts')
const python = process.env.PYTHON || 'python'

function q(value) {
  return `"${String(value).replace(/"/g, '\\"')}"`
}

execSync(`${q(python)} ../backend/tools/export_openapi.py ${q(openapiPath)}`, {
  cwd: frontendDir,
  stdio: 'inherit',
})

execSync(`npx openapi-typescript ${q(openapiPath)} -o ${q(outputPath)}`, {
  cwd: frontendDir,
  stdio: 'inherit',
})

console.log(`Generated API types at ${outputPath}`)

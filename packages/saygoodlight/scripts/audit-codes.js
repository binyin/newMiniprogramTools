#!/usr/bin/env node

/**
 * 兑换码审计脚本
 * 
 * 使用方法:
 *   node scripts/audit-codes.js --batch batch_123456_abc
 *   node scripts/audit-codes.js --status 0
 *   node scripts/audit-codes.js --openid oXXXXXX
 */

const fs = require('fs')
const { execSync } = require('child_process')

const args = process.argv.slice(2)
const params = {}
args.forEach(arg => {
  const [k, v] = arg.replace('--', '').split('=')
  params[k] = v
})

const ENV_ID = 'cloud1-0guiskpadbfb2681'

let query = {}
if (params.batch) query.batch_id = params.batch
if (params.status !== undefined) query.status = parseInt(params.status, 10)
if (params.openid) query.redeemed_openid = params.openid

console.log('Query:', JSON.stringify(query, null, 2))

const dataFile = '/tmp/audit-codes-data.json'
fs.writeFileSync(dataFile, JSON.stringify({
  action: 'query',
  query: query
}))

const { spawnSync } = require('child_process')

try {
  const mongoQuery = JSON.stringify({ find: 'redeem_codes', filter: query, limit: 100 })
  const escapedQuery = mongoQuery.replace(/"/g, '\\"')
  const cmd = `tcb db nosql execute --command '[{"TableName":"redeem_codes","CommandType":"QUERY","Command":"${escapedQuery}"}]' --json`
  const result = spawnSync('sh', ['-c', cmd], { encoding: 'utf-8', timeout: 30000 })
  const out = result.stdout
  const match = out.match(/\{[\s\S]*"results":\s*\[[\s\S]*\]\}\}/)
  if (match) {
    const data = JSON.parse(match[0])
    if (data.data?.results && data.data.results[0]) {
      data.data.results[0].forEach(doc => {
        console.log(`${doc.code} | ${doc.type} | status:${doc.status?.$numberInt || doc.status} | ${doc.batch_id}`)
      })
      console.log(`\nTotal: ${data.data.results[0].length}`)
    }
  }
} catch (err) {
  console.error('Error:', err.message)
  process.exit(1)
} finally {
  if (fs.existsSync(dataFile)) fs.unlinkSync(dataFile)
}
<template>
  <span class="db-icon" :style="styleObj" v-html="svgHtml" />
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { useUiStore } from '../stores/ui'

const ui = useUiStore()

const props = withDefaults(defineProps<{
  dbType: string
  size?: number
}>(), { size: 16 })

// Normalize dbType to a consistent key
function normalizeDbType(t: string): string {
  return t?.toUpperCase().replace(/[\s-]+/g, '_') || ''
}

// Map normalized dbType to SVG icon name
const SVG_ICON_MAP: Record<string, string> = {
  MYSQL: 'mysql',
  MARIADB: 'mariadb',
  POSTGRESQL: 'postgresql',
  OPENGAUSS: 'opengauss',
  GAUSSDB: 'gaussdb',
  KINGBASE: 'kingbase',
  KINGBASE_ES: 'kingbase',
  KINGBASEES: 'kingbase',
  SUNDB: 'sundb',
  COCKROACHDB: 'cockroach',
  REDSHIFT: 'redshift',
  ORACLE: 'oracle',
  OCEANBASE_ORACLE: 'oceanbase',
  OCEANBASEORACLE: 'oceanbase',
  DM: 'dameng',
  GBASE8A: 'gbase',
  GBASE8S: 'gbase',
  DB2: 'db2',
  INFORMIX: 'informix',
  SQLSERVER: 'sqlserver',
  SQL_SERVER: 'sqlserver',
  SQLITE: 'sqlite',
  H2: 'h2',
  HIVE: 'hive',
  CLICKHOUSE: 'clickhouse',
  DORIS: 'doris',
  STARROCKS: 'starrocks',
  OCEANBASE: 'oceanbase',
  TIDB: 'tidb',
  PRESTO: 'presto',
  APACHE_KYLIN: 'kylin',
  APACHEKYLIN: 'kylin',
  XUGUDB: 'xugudb',
  BIGQUERY: 'bigquery',
  ELASTICSEARCH: 'elasticsearch',
  TDENGINE: 'tdengine',
  MONGODB: 'mongodb',
  MONGODB_NATIVE: 'mongodb',
  MONGODBNATIVE: 'mongodb',
  REDIS: 'redis',
  KAFKA: 'kafka',
  DUCKDB: 'duckdb',
  NEO4J: 'neo4j',
  ARANGODB: 'arangodb',
}

// @ts-ignore vite glob import
const icons: Record<string, string> = import.meta.glob('../assets/icons/db/*.svg', { query: '?raw', import: 'default', eager: true })

const svgHtml = computed(() => {
  const key = normalizeDbType(props.dbType)
  const iconName = SVG_ICON_MAP[key] || 'database'
  const variantNames = ui.theme === 'dark' ? [`${iconName}_dark`, iconName] : [iconName]
  let raw: string | undefined
  for (const variantName of variantNames) {
    const path = `../assets/icons/db/${variantName}.svg`
    raw = icons[path] as string | undefined
    if (!raw) {
      const fallbackPath = Object.keys(icons).find(k => k.endsWith(`/${variantName}.svg`))
      raw = fallbackPath ? (icons[fallbackPath] as string) : undefined
    }
    if (raw) break
  }
  if (!raw) {
    raw = icons['../assets/icons/db/database.svg'] as string | undefined
  }
  if (!raw) return ''
  raw = raw.replace(/<svg([^>]*)>/i, (_match, attrs) => {
    const cleaned = String(attrs)
      .replace(/\swidth="[^"]*"/i, '')
      .replace(/\sheight="[^"]*"/i, '')
    return `<svg${cleaned} width="${props.size}" height="${props.size}">`
  })
  return raw
})

const styleObj = computed(() => ({
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
  width: `${props.size}px`,
  height: `${props.size}px`,
  lineHeight: 0,
  flexShrink: 0,
}))
</script>

<style scoped>
.db-icon {
  vertical-align: middle;
}
.db-icon :deep(svg) {
  display: block;
  max-width: 100%;
  max-height: 100%;
}
</style>

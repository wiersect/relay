import type { Catalog } from '../../i18n/core.ts'

export const mapLabels = {
  Active: ['Aktif', 'ทำงานอยู่', '活跃', 'Actif', 'Aktif'],
  Error: ['Kesalahan', 'ข้อผิดพลาด', '错误', 'Erreur', 'Ralat'],
  'Requests · {count}': [
    'Permintaan · {count}',
    'คำขอ · {count}',
    '请求数 · {count}',
    'Requêtes · {count}',
    'Permintaan · {count}',
  ],
  'View requests for {provider}': [
    'Lihat permintaan untuk {provider}',
    'ดูคำขอสำหรับ {provider}',
    '查看 {provider} 的请求',
    'Voir les requêtes pour {provider}',
    'Lihat permintaan untuk {provider}',
  ],
} as const satisfies Catalog

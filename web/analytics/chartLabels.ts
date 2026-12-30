import type { Catalog } from '../../i18n/core.ts'

export const chartLabels = {
  'Usage over time': [
    'Tren penggunaan',
    'แนวโน้มการใช้งาน',
    '使用趋势',
    'Évolution de l’utilisation',
    'Trend penggunaan',
  ],
  'By provider': [
    'Berdasarkan penyedia',
    'แยกตามผู้ให้บริการ',
    '按提供商统计',
    'Par fournisseur',
    'Mengikut penyedia',
  ],
  'Top models': ['Model teratas', 'โมเดลยอดนิยม', '热门模型', 'Modèles les plus utilisés', 'Model teratas'],
  'Previous providers': [
    'Penyedia sebelumnya',
    'ผู้ให้บริการก่อนหน้า',
    '上一组提供商',
    'Fournisseurs précédents',
    'Penyedia sebelumnya',
  ],
  'Next providers': [
    'Penyedia berikutnya',
    'ผู้ให้บริการถัดไป',
    '下一组提供商',
    'Fournisseurs suivants',
    'Penyedia seterusnya',
  ],
} as const satisfies Catalog

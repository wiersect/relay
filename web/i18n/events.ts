import { chats } from './chats.ts'
import { manualTask } from './manualTask.ts'
import { nineRouterErrors } from './nineRouter.ts'
import { recoveryLabels } from './recovery.ts'
import { reliability } from './reliability.ts'
import { extensionEvents } from './extensionEvents.ts'
import { reasoning } from './reasoning.ts'
import { media } from '../../i18n/media.ts'
import type { Catalog, Translate } from '../../i18n/core.ts'
export const events = {
  ...nineRouterErrors,
  ...extensionEvents,
  ...recoveryLabels,
  ...reliability,
  'Interrupted during a shell command. Inspect and retry.': [
    'Proses terhenti saat menjalankan perintah. Periksa lalu coba lagi.',
    'การทำงานหยุดระหว่างเรียกใช้คำสั่ง โปรดตรวจสอบแล้วลองอีกครั้ง',
    '执行命令时中断，请检查后重试。',
    'Exécution de la commande interrompue. Vérifiez le résultat et réessayez.',
    'Proses terhenti semasa menjalankan perintah. Semak dan cuba lagi.',
  ],
  'Agent settings changed. Confirming the API contract again.': [
    'Pengaturan agen berubah. Mengonfirmasi ulang kontrak API.',
    'การตั้งค่าเอเจนต์เปลี่ยนไป กำลังยืนยันข้อตกลง API อีกครั้ง',
    '智能体设置已更改，正在重新确认 API 约定。',
    'Paramètres de l’agent modifiés. Nouvelle confirmation du contrat d’API en cours.',
    'Tetapan ejen berubah. Mengesahkan semula kontrak API.',
  ],
  'Provider unavailable. Update this agent’s settings.': [
    'Penyedia tidak tersedia. Perbarui pengaturan agen ini.',
    'ผู้ให้บริการไม่พร้อมใช้งาน โปรดอัปเดตการตั้งค่าเอเจนต์นี้',
    '服务不可用。请更新此智能体的设置。',
    'Fournisseur indisponible. Modifiez les paramètres de cet agent.',
    'Penyedia tidak tersedia. Kemas kini tetapan ejen ini.',
  ],
  'Empty provider response': [
    'Respons penyedia kosong',
    'ผู้ให้บริการส่งคำตอบว่างเปล่า',
    '服务返回空响应',
    'Réponse vide du fournisseur',
    'Respons penyedia kosong',
  ],
  'Invalid tool batch': [
    'Kumpulan panggilan alat tidak valid',
    'ชุดคำขอใช้เครื่องมือไม่ถูกต้อง',
    '工具调用批次无效',
    'Lot d’appels d’outils incorrect',
    'Kumpulan panggilan alat tidak sah',
  ],
  'Project changed after your command. Retry on the latest version.': [
    'Proyek berubah setelah perintah dijalankan. Coba lagi pada versi terbaru.',
    'โปรเจกต์มีการเปลี่ยนแปลงหลังจากเรียกใช้คำสั่ง โปรดลองอีกครั้งกับเวอร์ชันล่าสุด',
    '命令执行后项目有变动，请在最新版本上重试。',
    'Le projet a changé après la commande. Réessayez avec la dernière version.',
    'Projek berubah selepas perintah dijalankan. Cuba lagi pada versi terkini.',
  ],
  'Concurrent changes to {value}. Retry against the latest version.': [
    'Ada perubahan bersamaan pada {value}. Coba lagi pada versi terbaru.',
    'มีการแก้ไข {value} พร้อมกัน โปรดลองอีกครั้งกับเวอร์ชันล่าสุด',
    '{value} 同时被修改，请在最新版本上重试。',
    'Modifications simultanées de {value}. Réessayez avec la dernière version.',
    'Perubahan serentak pada {value}. Cuba lagi pada versi terkini.',
  ],
  'No built-in check for these files. Run an approved build or test.': [
    'Tidak ada pemeriksaan bawaan untuk file ini. Jalankan build atau pengujian yang disetujui.',
    'ไม่มีการตรวจสอบในตัวสำหรับไฟล์เหล่านี้ โปรดเรียกใช้การสร้างหรือการทดสอบที่ได้รับอนุมัติ',
    '这些文件没有内置检查。请执行已获批准的构建或测试。',
    'Aucune vérification intégrée pour ces fichiers. Lancez une compilation ou un test approuvé.',
    'Tiada semakan terbina dalam untuk fail ini. Jalankan binaan atau ujian yang diluluskan.',
  ],
  'Requires an approved build or test': [
    'Perlu build atau pengujian yang disetujui',
    'ต้องใช้การสร้างหรือการทดสอบที่ได้รับอนุมัติ',
    '需要已获批准的构建或测试',
    'Compilation ou test approuvé nécessaire',
    'Memerlukan binaan atau ujian yang diluluskan',
  ],
  '{value} is empty': [
    '{value} kosong',
    '{value} ว่างเปล่า',
    '{value} 为空',
    '{value} est vide',
    '{value} kosong',
  ],
  '{value} has unresolved merge conflicts': [
    '{value} memiliki konflik penggabungan yang belum diselesaikan',
    'ยังมีข้อขัดแย้งจากการรวมไฟล์ {value}',
    '{value} 中仍有未解决的合并冲突',
    'Des conflits de fusion subsistent dans {value}',
    '{value} mempunyai konflik penggabungan yang belum selesai',
  ],
  'Project exceeds 512 files': [
    'Proyek melebihi 512 file',
    'โปรเจกต์มีไฟล์เกิน 512 ไฟล์',
    '项目超过 512 个文件',
    'Le projet dépasse 512 fichiers',
    'Projek melebihi 512 fail',
  ],
  'Project exceeds 8 MiB': [
    'Proyek melebihi 8 MiB',
    'โปรเจกต์มีขนาดเกิน 8 MiB',
    '项目超过 8 MiB',
    'Le projet dépasse 8 Mio',
    'Projek melebihi 8 MiB',
  ],
  'File exceeds 512 KiB': [
    'File melebihi 512 KiB',
    'ไฟล์มีขนาดเกิน 512 KiB',
    '文件超过 512 KiB',
    'Le fichier dépasse 512 Kio',
    'Fail melebihi 512 KiB',
  ],
  Starting: ['Memulai', 'กำลังเริ่ม', '正在启动', 'Démarrage', 'Memulakan'],
  'Replied to your message': [
    'Membalas pesan Anda',
    'ตอบข้อความของคุณแล้ว',
    '已回复你的消息',
    'Réponse envoyée',
    'Mesej anda telah dibalas',
  ],
  'Reviewing API contract': [
    'Meninjau kontrak API',
    'กำลังตรวจข้อตกลง API',
    '正在审核 API 约定',
    'Examen du contrat d’API',
    'Menyemak kontrak API',
  ],
  'Responding to you': [
    'Menyiapkan balasan',
    'กำลังตอบคุณ',
    '正在回复',
    'Réponse en préparation',
    'Sedang membalas',
  ],
  'Awaiting API contract agreement': [
    'Menunggu persetujuan kontrak API',
    'รอการยืนยันข้อตกลง API',
    '等待确认 API 约定',
    'En attente de l’accord sur l’API',
    'Menunggu persetujuan kontrak API',
  ],
  'API contract accepted': [
    'Kontrak API disetujui',
    'ยอมรับข้อตกลง API แล้ว',
    '已接受 API 约定',
    'Contrat d’API accepté',
    'Kontrak API diterima',
  ],
  'Assigned {value} tasks and proposed the API contract': [
    'Membagikan {value} tugas dan mengusulkan kontrak API',
    'มอบหมาย {value} งานและเสนอข้อตกลง API แล้ว',
    '已分配 {value} 个任务并提出 API 约定',
    '{value} tâches attribuées et contrat d’API proposé',
    'Menugaskan {value} tugas dan mencadangkan kontrak API',
  ],
  'Working on {value}': [
    'Mengerjakan {value}',
    'กำลังทำงาน {value}',
    '正在处理 {value}',
    'En cours · {value}',
    'Sedang mengerjakan {value}',
  ],
  'Wrote {value}': [
    'Menulis {value}',
    'เขียน {value} แล้ว',
    '已写入 {value}',
    'Écriture de {value}',
    'Menulis {value}',
  ],
  'Deleted {value}': [
    'Menghapus {value}',
    'ลบ {value} แล้ว',
    '已删除 {value}',
    'Suppression de {value}',
    'Memadamkan {value}',
  ],
  'From {value}': ['Dari {value}', 'จาก {value}', '来自 {value}', 'De {value}', 'Daripada {value}'],
  Verified: ['Terverifikasi', 'ตรวจสอบแล้ว', '已验证', 'Vérifié', 'Disahkan'],
  'Transpiled {value}': [
    'Mengompilasi {value}',
    'แปลงโค้ด {value} แล้ว',
    '已转译 {value}',
    'Transpilation de {value}',
    'Mengkompil {value}',
  ],
  'Parsed {value}': [
    'Mengurai {value}',
    'แยกวิเคราะห์ {value} แล้ว',
    '已解析 {value}',
    'Analyse de {value}',
    'Menghurai {value}',
  ],
  'Checked HTML and inline scripts/styles in {value}': [
    'Memeriksa HTML, skrip, dan gaya dalam {value}',
    'ตรวจ HTML สคริปต์และสไตล์ใน {value} แล้ว',
    '已检查 {value} 的 HTML、内嵌脚本和样式',
    'Vérification du HTML, des scripts et des styles intégrés dans {value}',
    'Menyemak HTML, skrip dan gaya dalam {value}',
  ],
  'Checked CSS structure in {value}': [
    'Memeriksa struktur CSS di {value}',
    'ตรวจโครงสร้าง CSS ใน {value} แล้ว',
    '已检查 {value} 的 CSS 结构',
    'Vérification de la structure CSS de {value}',
    'Menyemak struktur CSS dalam {value}',
  ],
  'Checked SVG root in {value}': [
    'Memeriksa elemen utama SVG di {value}',
    'ตรวจองค์ประกอบหลัก SVG ใน {value} แล้ว',
    '已检查 {value} 中的 SVG 根元素',
    'Vérification de la racine SVG de {value}',
    'Menyemak unsur akar SVG dalam {value}',
  ],
  'Checked document structure in {value}': [
    'Memeriksa struktur dokumen di {value}',
    'ตรวจโครงสร้างเอกสารใน {value} แล้ว',
    '已检查 {value} 的文档结构',
    'Vérification de la structure du document {value}',
    'Menyemak struktur dokumen dalam {value}',
  ],
  'Awaiting approval': [
    'Menunggu persetujuan',
    'รอการอนุมัติ',
    '等待批准',
    'En attente d’approbation',
    'Menunggu kelulusan',
  ],
  'Awaiting approval for {value}': [
    'Menunggu persetujuan untuk {value}',
    'รอการอนุมัติ {value}',
    '等待批准 {value}',
    'En attente d’approbation pour {value}',
    'Menunggu kelulusan untuk {value}',
  ],
  'Running approved command': [
    'Menjalankan perintah yang disetujui',
    'กำลังเรียกใช้คำสั่งที่อนุมัติแล้ว',
    '正在运行已批准的命令',
    'Exécution de la commande approuvée',
    'Menjalankan perintah yang diluluskan',
  ],
  'Approved command passed': [
    'Perintah yang disetujui berhasil',
    'คำสั่งที่อนุมัติผ่านแล้ว',
    '已批准的命令执行成功',
    'Commande approuvée réussie',
    'Perintah yang diluluskan berjaya',
  ],
  'Command approved': [
    'Perintah disetujui',
    'อนุมัติคำสั่งแล้ว',
    '已批准命令',
    'Commande approuvée',
    'Perintah diluluskan',
  ],
  'Command rejected': [
    'Perintah ditolak',
    'ปฏิเสธคำสั่งแล้ว',
    '已拒绝命令',
    'Commande refusée',
    'Perintah ditolak',
  ],
  'Command rejected by user': [
    'Perintah ditolak pengguna',
    'ผู้ใช้ปฏิเสธคำสั่ง',
    '用户拒绝了命令',
    'Commande refusée par l’utilisateur',
    'Perintah ditolak oleh pengguna',
  ],
  'Command finished': [
    'Perintah selesai',
    'คำสั่งเสร็จสิ้น',
    '命令已完成',
    'Commande terminée',
    'Perintah selesai',
  ],
  'Command failed': [
    'Perintah gagal',
    'คำสั่งล้มเหลว',
    '命令执行失败',
    'Échec de la commande',
    'Perintah gagal',
  ],
  'Command canceled': [
    'Perintah dibatalkan',
    'ยกเลิกคำสั่งแล้ว',
    '命令已取消',
    'Commande annulée',
    'Perintah dibatalkan',
  ],
  'Retry scheduled': [
    'Percobaan ulang dijadwalkan',
    'กำหนดการลองใหม่แล้ว',
    '已安排重试',
    'Nouvel essai programmé',
    'Percubaan semula dijadualkan',
  ],
  'Restored from checkpoint': [
    'Dipulihkan dari titik simpan',
    'กู้คืนจากจุดบันทึกแล้ว',
    '已从检查点恢复',
    'Restauration du point de contrôle',
    'Dipulihkan daripada titik semak',
  ],
  'Stopped by user': [
    'Dihentikan oleh pengguna',
    'ผู้ใช้หยุดการทำงาน',
    '用户已停止',
    'Arrêté par l’utilisateur',
    'Dihentikan oleh pengguna',
  ],
  'Stopped by user.': [
    'Dihentikan oleh pengguna.',
    'ผู้ใช้หยุดการทำงาน',
    '用户已停止。',
    'Arrêt demandé par l’utilisateur.',
    'Dihentikan oleh pengguna.',
  ],
  'Coordinator error': [
    'Kesalahan koordinator',
    'ข้อผิดพลาดของผู้ประสานงาน',
    '协调员错误',
    'Erreur du coordinateur',
    'Ralat penyelaras',
  ],
  'Contract disagreement': [
    'Kontrak belum disepakati',
    'ข้อตกลงไม่ตรงกัน',
    '约定存在分歧',
    'Désaccord sur le contrat',
    'Kontrak tidak dipersetujui',
  ],
  'Step limit reached': [
    'Batas langkah tercapai',
    'ถึงขีดจำกัดขั้นตอนแล้ว',
    '已达到步数上限',
    'Limite d’étapes atteinte',
    'Had langkah dicapai',
  ],
  'Cost limit reached': [
    'Batas biaya tercapai',
    'ถึงวงเงินแล้ว',
    '已达到费用上限',
    'Plafond de coût atteint',
    'Had kos dicapai',
  ],
  'Cost limit exceeded': [
    'Batas biaya terlampaui',
    'เกินวงเงิน',
    '费用超出上限',
    'Plafond de coût dépassé',
    'Had kos dilebihi',
  ],
  'Unknown agent': ['Agen tidak dikenal', 'ไม่พบเอเจนต์', '未知智能体', 'Agent inconnu', 'Ejen tidak dikenali'],
  'Unknown provider': [
    'Penyedia tidak dikenal',
    'ไม่พบผู้ให้บริการ',
    '未知服务商',
    'Fournisseur inconnu',
    'Penyedia tidak dikenali',
  ],
  'API key is too short': [
    'Kunci API terlalu pendek',
    'คีย์ API สั้นเกินไป',
    'API 密钥过短',
    'La clé API est trop courte',
    'Kunci API terlalu pendek',
  ],
  'Only enter a key in the API key field': [
    'Masukkan kunci hanya di kolom kunci API',
    'ใส่คีย์ในช่องคีย์ API เท่านั้น',
    '请仅在 API 密钥字段中输入密钥',
    'Saisissez la clé uniquement dans le champ de clé API',
    'Masukkan kunci hanya dalam medan kunci API',
  ],
  'Use HTTPS for remote API keys': [
    'Gunakan HTTPS untuk kunci API jarak jauh',
    'ใช้ HTTPS สำหรับคีย์ API ระยะไกล',
    '远程 API 密钥必须通过 HTTPS 传输',
    'Utilisez HTTPS pour les clés API distantes',
    'Gunakan HTTPS untuk kunci API jarak jauh',
  ],
  'Connection failed. Check the provider, credentials, model and endpoint.': [
    'Koneksi gagal. Periksa penyedia, kredensial, model, dan endpoint.',
    'เชื่อมต่อไม่สำเร็จ ตรวจสอบผู้ให้บริการ ข้อมูลรับรอง โมเดล และปลายทาง',
    '连接失败。请检查服务商、凭据、模型和端点。',
    'Échec de la connexion. Vérifiez le fournisseur, les identifiants, le modèle et l’URL.',
    'Sambungan gagal. Semak penyedia, kelayakan, model dan titik akhir.',
  ],
  'This agent still owns unfinished tasks': [
    'Agen ini masih memiliki tugas yang belum selesai',
    'เอเจนต์นี้ยังมีงานที่ไม่เสร็จ',
    '此智能体仍有未完成的任务',
    'Cet agent a encore des tâches en cours',
    'Ejen ini masih mempunyai tugas yang belum selesai',
  ],
  'The Coordinator is required': [
    'Koordinator wajib ada',
    'ต้องมีผู้ประสานงาน',
    '必须保留协调员',
    'Le coordinateur est obligatoire',
    'Penyelaras diperlukan',
  ],
  'Wait for this agent to finish or stop its task': [
    'Tunggu hingga agen selesai atau hentikan tugasnya',
    'รอให้เอเจนต์ทำงานเสร็จหรือหยุดงาน',
    '请等待智能体完成任务或先停止任务',
    'Attendez que l’agent termine ou arrêtez sa tâche',
    'Tunggu sehingga ejen selesai atau hentikan tugasnya',
  ],
  'Choose a failed task that has stopped': [
    'Pilih tugas gagal yang telah berhenti',
    'เลือกงานที่ล้มเหลวและหยุดแล้ว',
    '请选择已停止的失败任务',
    'Sélectionnez une tâche en échec déjà arrêtée',
    'Pilih tugas gagal yang telah berhenti',
  ],
  'Resume work before deciding this request': [
    'Lanjutkan pekerjaan sebelum memutuskan permintaan ini',
    'ดำเนินงานต่อก่อนตัดสินใจเกี่ยวกับคำขอนี้',
    '请先恢复工作再处理此请求',
    'Reprenez le travail avant de traiter cette demande',
    'Sambung kerja sebelum membuat keputusan untuk permintaan ini',
  ],
  'Check agent fields and lengths': [
    'Periksa kolom agen dan panjang teks',
    'ตรวจสอบช่องข้อมูลเอเจนต์และความยาวข้อความ',
    '请检查智能体字段和长度',
    'Vérifiez les champs de l’agent et leur longueur',
    'Semak medan ejen dan panjang teks',
  ],
  'Invalid price': ['Harga tidak valid', 'ราคาไม่ถูกต้อง', '价格无效', 'Prix incorrect', 'Harga tidak sah'],
  'Invalid URL': ['URL tidak valid', 'URL ไม่ถูกต้อง', '网址无效', 'URL incorrecte', 'URL tidak sah'],
  'Use a plain HTTP(S) base URL without credentials or query parameters': [
    'Gunakan URL dasar HTTP(S) tanpa kredensial atau parameter kueri',
    'ใช้ URL หลักแบบ HTTP(S) ที่ไม่มีข้อมูลรับรองหรือพารามิเตอร์',
    '请使用不含凭据或查询参数的 HTTP(S) 基础 URL',
    'Utilisez une URL de base HTTP(S) sans identifiants ni paramètres',
    'Gunakan URL asas HTTP(S) tanpa kelayakan atau parameter pertanyaan',
  ],
  'Use 2–1000 steps and a positive dollar limit up to 10000': [
    'Gunakan 2–1000 langkah dan batas biaya di atas 0 hingga 10.000 USD',
    'กำหนด 2–1,000 ขั้นตอน และวงเงินมากกว่า 0 ถึง 10,000 ดอลลาร์',
    '请设置 2 至 1000 步，费用上限大于 0 且不超过 10000 美元',
    'Indiquez 2 à 1 000 étapes et un plafond positif de 10 000 USD au maximum',
    'Gunakan 2–1000 langkah dan had kos melebihi 0 sehingga 10,000 USD',
  ],
  'Provider connection failed': [
    'Koneksi ke penyedia gagal',
    'เชื่อมต่อผู้ให้บริการไม่สำเร็จ',
    '服务商连接失败',
    'Échec de la connexion au fournisseur',
    'Sambungan kepada penyedia gagal',
  ],
  'Provider returned HTTP {value}': [
    'Penyedia mengembalikan HTTP {value}',
    'ผู้ให้บริการส่ง HTTP {value} กลับมา',
    '服务商返回 HTTP {value}',
    'Réponse HTTP {value} du fournisseur',
    'Penyedia mengembalikan HTTP {value}',
  ],
  'Add an API key for this provider': [
    'Tambahkan kunci API untuk penyedia ini',
    'เพิ่มคีย์ API สำหรับผู้ให้บริการนี้',
    '请为此服务商添加 API 密钥',
    'Ajoutez une clé API pour ce fournisseur',
    'Tambah kunci API bagi penyedia ini',
  ],
  'Choose a model before connecting': [
    'Pilih model sebelum menghubungkan',
    'เลือกโมเดลก่อนเชื่อมต่อ',
    '连接前请选择模型',
    'Choisissez un modèle avant la connexion',
    'Pilih model sebelum menyambung',
  ],
  'Failed to fetch': [
    'Tidak dapat menghubungi server',
    'ติดต่อเซิร์ฟเวอร์ไม่ได้',
    '无法连接服务器',
    'Impossible de joindre le serveur',
    'Tidak dapat menghubungi pelayan',
  ],
  'No project changes to verify': [
    'Tidak ada perubahan proyek untuk diverifikasi',
    'ไม่มีการเปลี่ยนแปลงให้ตรวจสอบ',
    '没有可验证的项目更改',
    'Aucune modification du projet à vérifier',
    'Tiada perubahan projek untuk disahkan',
  ],
  'File not found': [
    'File tidak ditemukan',
    'ไม่พบไฟล์',
    '未找到文件',
    'Fichier introuvable',
    'Fail tidak ditemui',
  ],
  'Invalid or reserved project path': [
    'Lokasi proyek tidak valid atau dicadangkan',
    'เส้นทางโปรเจกต์ไม่ถูกต้องหรือถูกสงวนไว้',
    '项目路径无效或已保留',
    'Chemin de projet incorrect ou réservé',
    'Laluan projek tidak sah atau dikhaskan',
  ],
  'Insufficient task budget for the next model call': [
    'Anggaran tugas tidak cukup untuk panggilan model berikutnya',
    'งบงานไม่พอสำหรับเรียกใช้โมเดลอีกครั้ง',
    '任务预算不足以再次调用模型',
    'Budget insuffisant pour la prochaine requête au modèle',
    'Bajet tugas tidak mencukupi untuk panggilan model seterusnya',
  ],
} as const satisfies Catalog
// Only match engine-owned prefixes. Leave file paths, command text and model output intact.
const templates = Object.keys(events)
  .filter((k) => k.includes('{value}'))
  .map((key) => {
    const [prefix, suffix] = key.split('{value}')
    return { key, prefix, suffix }
  })
export function localizeEvent(t: Translate, text: string): string {
  if (text.startsWith('Coordinator error · '))
    return t('Coordinator error') + ' · ' + localizeDetail(t, text.slice('Coordinator error · '.length))
  if (text.startsWith('Verified · '))
    return [
      t('Verified'),
      ...text
        .split(' · ')
        .slice(1)
        .map((part) => localizeDetail(t, part)),
    ].join(' · ')
  return localizeDetail(t, text)
}
function localizeDetail(t: Translate, text: string) {
  if (
    Object.hasOwn(chats, text) ||
    Object.hasOwn(manualTask, text) ||
    Object.hasOwn(events, text) ||
    Object.hasOwn(media, text) ||
    Object.hasOwn(reasoning, text)
  )
    return t(text)
  const separator = text.indexOf(': ')
  if (separator > 0 && text.slice(separator + 2) === 'Requires an approved build or test')
    return text.slice(0, separator) + ' · ' + t('Requires an approved build or test')
  for (const { key, prefix, suffix } of templates) {
    if (text.startsWith(prefix) && text.endsWith(suffix))
      return t(key, { value: text.slice(prefix.length, text.length - suffix.length) })
  }
  for (const prefix of ['Approved command passed', 'Command failed', 'Contract disagreement']) {
    if (text.startsWith(prefix + ': ')) return t(prefix) + ' · ' + text.slice(prefix.length + 2)
  }
  return text
}

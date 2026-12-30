import type { Catalog } from '../../i18n/core.ts'
export const access = {
  'Invalid password or code.': [
    'Kata sandi atau kode salah.',
    'รหัสผ่านหรือรหัสยืนยันไม่ถูกต้อง',
    '密码或验证码不正确。',
    'Mot de passe ou code incorrect.',
    'Kata laluan atau kod salah.',
  ],
  'Use a different password with 8 to 128 characters.': [
    'Gunakan kata sandi lain dengan 8 hingga 128 karakter.',
    'ใช้รหัสผ่านใหม่ที่ต่างจากเดิม 8 ถึง 128 อักขระ',
    '请换用一个长度为 8 到 128 个字符的新密码。',
    'Choisissez un autre mot de passe de 8 à 128 caractères.',
    'Gunakan kata laluan lain dengan 8 hingga 128 aksara.',
  ],
  'Sign in again.': [
    'Silakan masuk kembali.',
    'กรุณาเข้าสู่ระบบอีกครั้ง',
    '请重新登录。',
    'Veuillez vous reconnecter.',
    'Sila log masuk semula.',
  ],
  'Start two-factor setup again.': [
    'Mulai ulang pengaturan autentikasi dua faktor.',
    'เริ่มตั้งค่าการยืนยันตัวตนสองปัจจัยอีกครั้ง',
    '请重新设置双重身份验证。',
    'Recommencez la configuration de l’authentification à deux facteurs.',
    'Mulakan semula persediaan pengesahan dua faktor.',
  ],
  'Too many attempts. Try again later.': [
    'Terlalu banyak percobaan. Coba lagi nanti.',
    'ลองหลายครั้งเกินไป โปรดลองใหม่ในภายหลัง',
    '尝试次数过多，请稍后再试。',
    'Trop de tentatives. Réessayez plus tard.',
    'Terlalu banyak percubaan. Cuba lagi nanti.',
  ],
  'Sign out of Relay': [
    'Keluar dari Relay',
    'ออกจากระบบ Relay',
    '退出 Relay',
    'Se déconnecter de Relay',
    'Log keluar daripada Relay',
  ],
} as const satisfies Catalog

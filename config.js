// Edit di sini. Logo/strip/iklan juga bisa diubah dari Admin Panel (disimpan di database, menimpa nilai di bawah). Banner permanen: hanya diubah lewat file ini.
module.exports = {
  owner: { username: 'bayu', password: 'bayu123' }, // akun owner awal, GANTI setelah login

  // ===== Halaman "About Developer" (tab </>) + data yang dipakai AI =====
  // Sosmed boleh diisi URL lengkap (https://t.me/bayu_zip) atau cukup username/nomor. Kosongkan yang tidak mau ditampilkan.
  developer: {
    nama: 'bayu clock',
    umur: '16',
    sekolah: 'smpn2 rantau utara',
    kelas: 'IX-2',           
    hobi: 'VOLLEY BALL',           
    akun: '',             
    banner: '',          
    foto: 'https://files.catbox.moe/sn14fx.png',            
    ig: 'https://instagram.com/semp4k_b3l4mpv',
    tiktok: 'https://www.tiktok.com/@yuuuuu12jr',
    wa: 'https://wa.me/6283181364952',
    tele: 'https://t.me/bayu_zip'
  },

  // ===== Chat AI (tombol di kanan title bar) =====
  ai: {
    aktif: true,            
    model: 'v4',            
    namaAi: 'Bayu asisten AI',      
    sifat: 'ramah, santai, humoris tapi tetap sopan, jawaban singkat dan jelas, tidak kaku'
  },

  site: {
    name: 'BAYU MUSIC♪',
    logo: 'https://files.catbox.moe/sn14fx.png',
    icon: 'https://files.catbox.moe/sn14fx.png',
    saluran: 'https://whatsapp.com/channel/0029Vb6zxVp3wtb3KKJJWL2X',
    strip: ['gratis', 'tanpa ribet', 'tidak ada iklan', 'update rutin'],
    // Banner beranda PERMANEN (tidak ada di Admin Panel). Banner HANYA video mp4: file lokal public/media/banner.mp4 (H.264 + AAC supaya bisa diputar di semua HP) atau URL langsung ke file .mp4.
    banner: { title: 'Dengar Tanpa Batas', text: 'Cari lagu apa saja', video: 'media/banner.mp4' },
    genres: ['sad', 'pop', 'rock', 'jazz', 'lofi', 'dangdut', 'hiphop', 'akustik'],
    suggest: ['duka', 'surat cinta untuk starla', 'wiro', 'sempurna']
  }
};

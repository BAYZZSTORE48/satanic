// Edit di sini. Logo/strip/iklan juga bisa diubah dari Admin Panel (disimpan di database, menimpa nilai di bawah). Banner permanen: hanya diubah lewat file ini.
module.exports = {
  owner: { username: 'bayu', password: 'bayu123' }, // akun owner awal, GANTI setelah login

  // ===== Halaman "About Developer" (tab </>) + data yang dipakai AI =====
  // Sosmed boleh diisi URL lengkap (https://t.me/bayu_zip) atau cukup username/nomor. Kosongkan yang tidak mau ditampilkan.
  developer: {
    nama: 'Bayu dev',
    umur: '16',
    sekolah: 'smpn2 rantau utara',
    kelas: 'IX-2',            // mis. 'IX' / 'kelas 9'
    hobi: 'VOLLEY BALL',             // mis. 'ngoding, dengar musik'
    akun: '',             // username / ID akun developer di web ini (kosong = akun owner pertama)
    banner: '',           // URL gambar banner profil developer (kosong = otomatis pakai banner/cover dari akun developer)
    foto: '',             // URL foto profil developer (kosong = otomatis pakai foto profil dari akun developer)
    ig: 'https://instagram.com/semv4k_b3l4mpu',
    tiktok: 'https://www.tiktok.com/@yuuuuu12jr',
    wa: 'https://wa.me/6283181364952',
    tele: 'https://t.me/bayu_zip'
  },

  // ===== Chat AI (tombol di kanan title bar) =====
  ai: {
    aktif: true,            // false = tombol chat AI disembunyikan
    model: 'v4',            // v4 = DeepSeek-V4 Flash | r1 = DeepSeek-R1 | v3 = DeepSeek-V3.2
    namaAi: 'Bayu asisten AI',      // nama AI
    sifat: 'ramah, santai, humoris tapi tetap sopan, jawaban singkat dan jelas, tidak kaku' // sifat / gaya bicara AI
  },

  site: {
    name: 'BAYU MUSIC',
    logo: 'https://files.catbox.moe/f1w24u.jpg', // URL gambar / data URI. Kosong = logo bawaan
    // Ikon situs = gambar yang muncul di tab browser, riwayat Chrome, bookmark, dan layar utama HP (menggantikan huruf "V" polos).
    // Isi: URL gambar (https://...), data URI, atau nama file di folder public (mis. 'icon.png'). Kosong = pakai gambar dari logo di atas.
    // Disarankan gambar kotak (1:1), PNG/JPG, minimal 192x192.
    icon: 'https://files.catbox.moe/wu73lq.png',
    strip: ['free', 'cool', 'no ads', 'no hassle'],
    // Banner beranda PERMANEN (tidak ada di Admin Panel). Banner HANYA video mp4: file lokal public/media/banner.mp4 (H.264 + AAC supaya bisa diputar di semua HP) atau URL langsung ke file .mp4.
    banner: { title: 'Dengar Tanpa Batas', text: 'Cari lagu apa saja', video: 'media/banner.mp4' },
    genres: ['sad', 'pop', 'rock', 'jazz', 'lofi', 'dangdut', 'hiphop', 'akustik'],
    suggest: ['duka', 'surat cinta untuk starla', 'wiro', 'sempurna']
  }
};

// Edit di sini. Logo/banner/strip juga bisa diubah dari Admin Panel (disimpan di data.json, menimpa nilai di bawah).
module.exports = {
  googleClientId: '', // isi OAuth Client ID Google (Web) agar tombol "Masuk dengan Google" aktif
  owner: { username: 'owner', password: 'owner123' }, // akun owner awal, GANTI setelah login
  site: {
    name: 'BLOCKTUNE',
    logo: '', // URL gambar / data URI. Kosong = logo bawaan
    strip: ['free', 'cool', 'no ads', 'no hassle'],
    banners: [
      { title: 'Dengar Tanpa Batas', text: 'Cari lagu apa saja', img: '' },
      { title: 'Mood Sedih?', text: 'Playlist galau menunggu', img: '' },
      { title: 'Lagi Semangat', text: 'Pop & rock favorit', img: '' },
      { title: 'Santai Dulu', text: 'Lofi dan akustik', img: '' },
      { title: 'Lirik Lengkap', text: 'Cari lewat lirik', img: '' }
    ],
    genres: ['sad', 'pop', 'rock', 'jazz', 'lofi', 'dangdut', 'hiphop', 'akustik'],
    suggest: ['duka', 'surat cinta untuk starla', 'hati hati di jalan', 'sempurna']
  }
};

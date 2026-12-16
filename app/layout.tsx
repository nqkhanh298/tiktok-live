import type { Metadata } from 'next'
import './styles.css'

export const metadata: Metadata = {
  title: 'Vẽ Vui',
  description: 'Biến một câu tiếng Việt thành tranh hoạt hình.',
}

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="vi"><body>{children}</body></html>
}

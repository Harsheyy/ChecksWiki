import { Outlet } from 'react-router'
import { Footer } from '@checks-wiki/shared/Footer'
import { Navbar } from './Navbar'
import { DevStrip } from './mock/DevStrip'

export default function App() {
  return (
    <>
      <Navbar />
      <main className="page">
        <Outlet />
      </main>
      <Footer />
      <DevStrip />
    </>
  )
}

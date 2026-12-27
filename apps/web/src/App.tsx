import type { QueryClient } from '@tanstack/react-query';
import { Navigate, Outlet, Route, Routes } from 'react-router';
import { Login, Reset, SignUp, Verify } from './pages/Auth';
import { BookingPage, PaymentResult, PayPage } from './pages/Booking';
import { DrivePage } from './pages/Drive';
import { DriverPage } from './pages/Driver';
import { Home } from './pages/Home';
import { Help, HowItWorks, Legal, RouteList, RoutePage, Safety } from './pages/Info';
import { IdentityPage } from './pages/Identity';
import { MyBookings, MyLayout, MyOffers, MyTrips, Notifications, Profile } from './pages/My';
import { NotFound } from './pages/NotFound';
import { OfferPage } from './pages/Offer';
import { Publish } from './pages/Publish';
import { SearchPage } from './pages/Search';
import { TripPage } from './pages/Trip';
import { WalletPage } from './pages/Wallet';
import { SessionProvider } from './state/session';
import { Layout } from './ui/Layout';
import { SignedIn } from './ui/parts';

export const App = ({ client }: { client: QueryClient }) => (
  <SessionProvider client={client}>
    <Routes>
      <Route element={<Layout />}>
        <Route index element={<Home />} />
        <Route path="search" element={<SearchPage />} />
        <Route path="trips/:id" element={<TripPage />} />
        <Route path="routes" element={<RouteList />} />
        <Route path="routes/:slug" element={<RoutePage />} />
        <Route path="how-it-works" element={<HowItWorks />} />
        <Route path="safety" element={<Safety />} />
        <Route path="help" element={<Help />} />
        <Route path="legal" element={<Legal />} />
        <Route path="publish" element={<Publish />} />
        <Route path="login" element={<Login />} />
        <Route path="signup" element={<SignUp />} />
        <Route path="verify" element={<Verify />} />
        <Route path="reset" element={<Reset />} />
        <Route element={<SignedIn><Outlet /></SignedIn>}>
          <Route path="my" element={<MyLayout />}>
            <Route index element={<Navigate to="/my/bookings" replace />} />
            <Route path="bookings" element={<MyBookings />} />
            <Route path="offers" element={<MyOffers />} />
            <Route path="trips" element={<MyTrips />} />
          </Route>
          <Route path="bookings/:id" element={<BookingPage />} />
          <Route path="bookings/:id/pay" element={<PayPage />} />
          <Route path="payment" element={<PaymentResult />} />
          <Route path="offers/:id" element={<OfferPage />} />
          <Route path="drive/:id" element={<DrivePage />} />
          <Route path="driver" element={<DriverPage />} />
          <Route path="wallet" element={<WalletPage />} />
          <Route path="identity" element={<IdentityPage />} />
          <Route path="account" element={<Profile />} />
          <Route path="notifications" element={<Notifications />} />
        </Route>
        <Route path="*" element={<NotFound />} />
      </Route>
    </Routes>
  </SessionProvider>
);

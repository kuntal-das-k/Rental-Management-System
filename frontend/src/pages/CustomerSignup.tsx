import { GoogleSignIn } from '../components/GoogleSignIn';
import React, { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api } from '../api/client';
import { useAuthStore } from '../store/useAuthStore';
import { Eye, EyeOff, ArrowUpRight, AlertCircle } from 'lucide-react';

export const CustomerSignup: React.FC = () => {
  const navigate = useNavigate();
  const setAuth = useAuthStore((state) => state.setAuth);

  const [formData, setFormData] = useState({
    firstName: '',
    lastName: '',
    email: '',
    password: '',
    confirmPassword: '',
  });

  const [showPassword, setShowPassword] = useState(false);
  const [agreeTerms, setAgreeTerms] = useState(true);
  const [errorMessage, setErrorMessage] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMessage('');

    if (!agreeTerms) {
      setErrorMessage('You must agree to the Terms & Conditions to proceed.');
      return;
    }

    if (formData.password !== formData.confirmPassword) {
      setErrorMessage('Passwords do not match');
      return;
    }

    const emailRegex =
      /^[a-zA-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(?:\.[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)*$/;
    if (!emailRegex.test(formData.email.trim())) {
      setErrorMessage('Please enter a valid email address (e.g. user@example.com)');
      return;
    }

    setIsSubmitting(true);

    try {
      const res = await api.post('/auth/signup/customer', {
        ...formData,
        email: formData.email.trim().toLowerCase(),
      });
      const { user, accessToken } = res.data.data;
      setAuth(user, accessToken);
      navigate('/');
    } catch (err: any) {
      setErrorMessage(err.response?.data?.error || 'Customer registration failed');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#F4F4F6] flex items-center justify-center p-4 sm:p-6 lg:p-10 font-sans">
      <div className="grid grid-cols-1 lg:grid-cols-12 w-full max-w-5xl rounded-[32px] overflow-hidden bg-white shadow-2xl border border-slate-200/80 min-h-[660px]">
        {/* Left Hero Image Panel */}
        <div className="lg:col-span-6 relative p-8 lg:p-10 flex flex-col justify-between overflow-hidden bg-slate-950 min-h-[300px] lg:min-h-full">
          {/* Background Image */}
          <img
            src="https://images.unsplash.com/photo-1509316975850-ff9c5deb0cd9?auto=format&fit=crop&w=1200&q=80"
            alt="Dune Landscape"
            className="absolute inset-0 w-full h-full object-cover brightness-[0.75] contrast-[1.1] transition-transform duration-700 hover:scale-105"
          />
          <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/20 to-black/40 pointer-events-none" />

          {/* Top Brand Header */}
          <div className="relative z-10 flex items-center justify-between">
            <Link to="/" className="flex items-center gap-2">
              <span className="text-2xl font-black tracking-tight text-white font-mono">TWINSIX</span>
            </Link>

            <Link
              to="/"
              className="px-4 py-1.5 rounded-full bg-white/10 hover:bg-white/20 border border-white/30 text-xs font-semibold text-white backdrop-blur-md transition-all flex items-center gap-1"
            >
              <span>Back to website</span>
              <ArrowUpRight className="w-3.5 h-3.5" />
            </Link>
          </div>

          {/* Bottom Hero Tagline */}
          <div className="relative z-10 space-y-4">
            <h2 className="text-2xl sm:text-3xl lg:text-4xl font-normal text-white tracking-tight leading-tight max-w-sm">
              Capturing Moments, Creating Memories
            </h2>

            {/* Carousel Dots Indicator */}
            <div className="flex items-center gap-2 pt-2">
              <span className="w-6 h-1 rounded-full bg-white/40"></span>
              <span className="w-6 h-1 rounded-full bg-white/40"></span>
              <span className="w-10 h-1 rounded-full bg-white"></span>
            </div>
          </div>
        </div>

        {/* Right Form Panel */}
        <div className="lg:col-span-6 p-8 sm:p-10 lg:p-12 flex flex-col justify-center bg-white text-slate-900 space-y-5">
          {/* Header */}
          <div className="space-y-1">
            <h1 className="text-3xl font-extrabold tracking-tight text-slate-900">Create an account</h1>
            <p className="text-xs text-slate-500 font-medium">
              Already have an account?{' '}
              <Link to="/login" className="font-semibold text-slate-900 underline underline-offset-4 hover:text-slate-600">
                Log in
              </Link>
            </p>
          </div>

          {errorMessage && (
            <div className="p-3.5 rounded-2xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-semibold flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 text-rose-600" />
              <span>{errorMessage}</span>
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-3.5">
            {/* First & Last Name */}
            <div className="grid grid-cols-2 gap-3">
              <div className="border border-slate-200 focus-within:border-slate-900 rounded-2xl px-4 py-2 bg-white transition-all">
                <label className="block text-[10px] font-medium text-slate-400 uppercase tracking-wider">First name</label>
                <input
                  type="text"
                  required
                  value={formData.firstName}
                  onChange={(e) => setFormData({ ...formData, firstName: e.target.value })}
                  placeholder="Fletcher"
                  className="w-full text-xs font-semibold text-slate-900 bg-transparent outline-none placeholder:text-slate-300 py-1"
                />
              </div>
              <div className="border border-slate-200 focus-within:border-slate-900 rounded-2xl px-4 py-2 bg-white transition-all">
                <label className="block text-[10px] font-medium text-slate-400 uppercase tracking-wider">Last name</label>
                <input
                  type="text"
                  required
                  value={formData.lastName}
                  onChange={(e) => setFormData({ ...formData, lastName: e.target.value })}
                  placeholder="Smith"
                  className="w-full text-xs font-semibold text-slate-900 bg-transparent outline-none placeholder:text-slate-300 py-1"
                />
              </div>
            </div>

            {/* Email Field */}
            <div className="border border-slate-200 focus-within:border-slate-900 rounded-2xl px-4 py-2 bg-white transition-all">
              <label className="block text-[10px] font-medium text-slate-400 uppercase tracking-wider">Email</label>
              <input
                type="email"
                required
                value={formData.email}
                onChange={(e) => setFormData({ ...formData, email: e.target.value })}
                placeholder="name@example.com"
                className="w-full text-xs font-semibold text-slate-900 bg-transparent outline-none placeholder:text-slate-300 py-1"
              />
            </div>

            {/* Password Field */}
            <div className="border border-slate-200 focus-within:border-slate-900 rounded-2xl px-4 py-2 bg-white transition-all">
              <div className="flex items-center justify-between">
                <label className="block text-[10px] font-medium text-slate-400 uppercase tracking-wider">Password</label>
              </div>
              <div className="flex items-center justify-between gap-2 py-1">
                <input
                  type={showPassword ? 'text' : 'password'}
                  required
                  value={formData.password}
                  onChange={(e) => setFormData({ ...formData, password: e.target.value })}
                  placeholder="Enter your password"
                  className="w-full text-xs font-semibold text-slate-900 bg-transparent outline-none placeholder:text-slate-300"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword(!showPassword)}
                  className="text-slate-400 hover:text-slate-700 transition-colors p-0.5"
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            {/* Confirm Password Field */}
            <div className="border border-slate-200 focus-within:border-slate-900 rounded-2xl px-4 py-2 bg-white transition-all">
              <label className="block text-[10px] font-medium text-slate-400 uppercase tracking-wider">Confirm Password</label>
              <input
                type="password"
                required
                value={formData.confirmPassword}
                onChange={(e) => setFormData({ ...formData, confirmPassword: e.target.value })}
                placeholder="Confirm password"
                className="w-full text-xs font-semibold text-slate-900 bg-transparent outline-none placeholder:text-slate-300 py-1"
              />
            </div>

            {/* Checkbox */}
            <div className="flex items-center gap-2.5 pt-1">
              <input
                type="checkbox"
                id="terms_checkbox"
                checked={agreeTerms}
                onChange={(e) => setAgreeTerms(e.target.checked)}
                className="w-4 h-4 rounded text-slate-950 accent-slate-950 cursor-pointer"
              />
              <label htmlFor="terms_checkbox" className="text-xs text-slate-600 font-medium cursor-pointer">
                I agree to the{' '}
                <a href="#terms" className="font-semibold text-slate-900 underline underline-offset-2">
                  Terms & Conditions
                </a>
              </label>
            </div>

            {/* Submit Button */}
            <button
              type="submit"
              disabled={isSubmitting}
              className="w-full py-3.5 rounded-2xl bg-slate-950 hover:bg-slate-800 text-white font-semibold text-xs transition-all shadow-sm active:scale-[0.99] disabled:opacity-50 disabled:cursor-not-allowed mt-2"
            >
              {isSubmitting ? 'Creating account...' : 'Create account'}
            </button>
          </form>

          {agreeTerms && <GoogleSignIn />}
        </div>
      </div>
    </div>
  );
};

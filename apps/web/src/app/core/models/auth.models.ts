// Defines the data types and enums for authentication, including user roles,
// user profile structures, and API request/response payloads for login and registration.

// System-wide authorization tiers controlling dashboard access and API privileges.
export enum AccessRole {
  PATIENT = 'PATIENT',
  STAFF = 'STAFF',
  ADMIN = 'ADMIN',
}

// Institutional affiliations at DLSU-D used for clinical triage and demographic classification.
export enum ClinicAffiliation {
  STUDENT = 'STUDENT',
  FACULTY = 'FACULTY',
  STAFF = 'STAFF',
}

// Supported delivery channels for registration verification and password reset OTPs.
export enum VerificationChannel {
  EMAIL = 'EMAIL',
  SMS = 'SMS',
}

// Authenticated user model stored in client session state.
export type AuthUser = {
  id: number;
  fullName: string;
  email: string;
  phoneNumber?: string | null;
  role: string;
  affiliation?: string;
  isActive: boolean;
  inAppNotificationsEnabled?: boolean;
  externalNotificationsEnabled?: boolean;
};

// API payload contract returned by the /users/me profile endpoint.
export type UserProfileResponse = {
  message?: string;
  id: number;
  fullName: string;
  email: string;
  phoneNumber: string | null;
  affiliation: string;
  role: string;
  isActive: boolean;
  inAppNotificationsEnabled?: boolean;
  externalNotificationsEnabled?: boolean;
};

export type UpdateProfileRequest = {
  fullName: string;
};

export type UpdateNotificationPreferencesRequest = {
  inAppNotificationsEnabled?: boolean;
  externalNotificationsEnabled?: boolean;
};

export type VerifyCurrentPasswordOtpRequest = {
  otp: string;
};

export type ConfirmPasswordChangeRequest = {
  resetToken: string;
  newPassword: string;
  confirmPassword: string;
};

export type ConfirmPasswordChangeResponse = {
  message: string;
  accessToken: string;
};

export type RequestPhoneChangeOtpRequest = {
  newPhoneNumber: string;
};

export type RequestPhoneChangeOtpResponse = {
  message: string;
  cooldownSeconds: number;
  maskedPhoneNumber: string;
};

export type VerifyPhoneChangeOtpRequest = {
  newPhoneNumber: string;
  otp: string;
};

export type ClinicHours = {
  slotDurationMinutes: number;
  openingTime: string;
  closingTime: string;
  lunchStart: string | null;
  lunchEnd: string | null;
};

export type ClinicHoursPreview = {
  regenerateFrom: string;
  affectedSlots: number;
  affectedAppointments: number;
  dates: string[];
  bookings: { date: string; startTime: string; endTime: string }[];
};

export type UpdateClinicHoursRequest = ClinicHours & {
  regenerateFrom: string;
  bookingAction: 'KEEP' | 'CANCEL';
};

export type UpdateClinicHoursResponse = {
  message: string;
  clinicHours: ClinicHours;
  slotsGenerated: number;
  cancelledAppointments: number;
  keptAppointments: number;
};

export type SystemStatusResponse = {
  maintenanceMode: boolean;
  clinicHours?: ClinicHours;
};

export type SetMaintenanceResponse = {
  message: string;
  maintenanceMode: boolean;
  updatedAt?: string;
};

// Request body required for user login authentication.
export type LoginRequest = {
  email: string;
  password: string;
};

// Response payload returned upon successful login containing the JWT bearer token.
export type LoginResponse = {
  message: string;
  userId: number;
  role: string;
  accessToken: string;
};

// Request payload required for patient account registration.
export type RegisterRequest = {
  fullName: string;
  email: string;
  phoneNumber: string;
  password: string;
  affiliation: ClinicAffiliation;
  verificationChannel?: VerificationChannel;
};

// Response payload returned upon successful account registration.
export type RegisterResponse = {
  message: string;
  userId: number;
  email?: string;
  verificationChannel?: VerificationChannel;
  requiresEmailVerification?: boolean;
};

// Request payload to verify a newly registered account with OTP.
export type VerifyEmailRequest = {
  email: string;
  otp: string;
};

// Response payload returned after email verification.
export type VerifyEmailResponse = {
  message: string;
};

// Request payload to resend account verification OTP.
export type ResendVerificationRequest = {
  email: string;
  channel?: VerificationChannel;
};

// Response payload returned after resending verification OTP.
export type ResendVerificationResponse = {
  message: string;
  cooldownSeconds: number;
};

// Request payload to initiate email or SMS OTP password reset.
export type RequestPasswordResetRequest = {
  email: string;
  channel?: VerificationChannel;
};

// Response payload returned after requesting a password reset OTP.
export type RequestPasswordResetResponse = {
  message: string;
  cooldownSeconds: number;
};

// Request payload to verify an email OTP for password reset.
export type VerifyPasswordResetOtpRequest = {
  email: string;
  otp: string;
};

// Response payload containing the single-use reset proof token.
export type VerifyPasswordResetOtpResponse = {
  message: string;
  resetToken: string;
};

// Request payload to finalize password reset.
export type ResetPasswordRequest = {
  resetToken: string;
  newPassword: string;
  confirmPassword: string;
};

// Response payload returned upon successful password reset.
export type ResetPasswordResponse = {
  message: string;
};

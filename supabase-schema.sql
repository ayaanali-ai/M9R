-- RunLeak Supabase Schema
-- Run this in the Supabase SQL Editor

-- Waitlist leads table
CREATE TABLE IF NOT EXISTS waitlist_leads (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  email TEXT NOT NULL,
  source TEXT DEFAULT 'website',
  created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_waitlist_leads_email ON waitlist_leads(email);

-- Trace submissions table
CREATE TABLE IF NOT EXISTS trace_submissions (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name TEXT NOT NULL,
  email TEXT NOT NULL,
  company TEXT,
  agent_type TEXT,
  spend_range TEXT,
  trace_text TEXT NOT NULL,
  status TEXT DEFAULT 'new' CHECK (status IN ('new', 'reviewing', 'report_sent', 'rejected')),
  created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_trace_submissions_status ON trace_submissions(status);
CREATE INDEX IF NOT EXISTS idx_trace_submissions_email ON trace_submissions(email);

-- Demo reports table (optional tracking)
CREATE TABLE IF NOT EXISTS demo_reports (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  email TEXT,
  report_json JSONB,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

-- Enable Row Level Security
ALTER TABLE waitlist_leads ENABLE ROW LEVEL SECURITY;
ALTER TABLE trace_submissions ENABLE ROW LEVEL SECURITY;
ALTER TABLE demo_reports ENABLE ROW LEVEL SECURITY;

-- Allow inserts from anon key (for the public forms)
CREATE POLICY "Allow anon insert on waitlist_leads" ON waitlist_leads
  FOR INSERT TO anon WITH CHECK (true);

CREATE POLICY "Allow anon insert on trace_submissions" ON trace_submissions
  FOR INSERT TO anon WITH CHECK (true);

CREATE POLICY "Allow anon insert on demo_reports" ON demo_reports
  FOR INSERT TO anon WITH CHECK (true);

-- Only allow select to authenticated users (admin)
CREATE POLICY "Allow authenticated select on trace_submissions" ON trace_submissions
  FOR SELECT TO authenticated USING (true);

CREATE POLICY "Allow authenticated update on trace_submissions" ON trace_submissions
  FOR UPDATE TO authenticated USING (true) WITH CHECK (true);

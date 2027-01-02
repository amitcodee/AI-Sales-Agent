-- ==============================================
-- AI Sales Agent - Database Schema
-- PostgreSQL 16+
-- ==============================================

-- Enable UUID extension
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";
CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- ==============================================
-- USERS & AUTH
-- ==============================================
CREATE TABLE users (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    email VARCHAR(255) UNIQUE NOT NULL,
    password_hash VARCHAR(255) NOT NULL,
    full_name VARCHAR(255) NOT NULL,
    role VARCHAR(50) DEFAULT 'admin' CHECK (role IN ('admin', 'manager', 'viewer')),
    is_active BOOLEAN DEFAULT true,
    last_login_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX idx_users_email ON users(email);

-- ==============================================
-- LEADS
-- ==============================================
CREATE TABLE leads (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    company_name VARCHAR(500) NOT NULL,
    website VARCHAR(1000),
    industry VARCHAR(255),
    location_country VARCHAR(100),
    location_city VARCHAR(255),
    location_full VARCHAR(500),
    company_size VARCHAR(50),
    business_type VARCHAR(255),
    source VARCHAR(255) NOT NULL,
    source_url TEXT,
    discovery_date DATE DEFAULT CURRENT_DATE,
    status VARCHAR(50) DEFAULT 'new' CHECK (status IN (
        'new', 'qualified', 'researched', 'contacted', 'replied',
        'meeting_scheduled', 'converted', 'disqualified', 'unsubscribed'
    )),
    qualification_score INTEGER DEFAULT 0 CHECK (qualification_score >= 0 AND qualification_score <= 100),
    tags TEXT[],
    notes TEXT,
    assigned_to UUID REFERENCES users(id),
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX idx_leads_status ON leads(status);
CREATE INDEX idx_leads_industry ON leads(industry);
CREATE INDEX idx_leads_country ON leads(location_country);
CREATE INDEX idx_leads_created ON leads(created_at DESC);
CREATE INDEX idx_leads_company ON leads(company_name);
CREATE INDEX idx_leads_qualification ON leads(qualification_score DESC);
CREATE UNIQUE INDEX idx_leads_website_unique ON leads(website) WHERE website IS NOT NULL;

-- ==============================================
-- CONTACTS
-- ==============================================
CREATE TABLE contacts (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    lead_id UUID NOT NULL REFERENCES leads(id) ON DELETE CASCADE,
    first_name VARCHAR(255),
    last_name VARCHAR(255),
    full_name VARCHAR(500),
    email VARCHAR(500) NOT NULL,
    role VARCHAR(255),
    designation VARCHAR(255),
    phone VARCHAR(100),
    linkedin_url TEXT,
    source VARCHAR(255),
    source_url TEXT,
    discovery_date DATE DEFAULT CURRENT_DATE,
    is_primary BOOLEAN DEFAULT false,
    status VARCHAR(50) DEFAULT 'discovered' CHECK (status IN (
        'discovered', 'verified', 'invalid', 'bounced', 'unsubscribed', 'suppressed'
    )),
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX idx_contacts_lead ON contacts(lead_id);
CREATE INDEX idx_contacts_email ON contacts(email);
CREATE INDEX idx_contacts_status ON contacts(status);
CREATE UNIQUE INDEX idx_contacts_email_unique ON contacts(email);

-- ==============================================
-- EMAIL VERIFICATIONS
-- ==============================================
CREATE TABLE email_verifications (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    contact_id UUID NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
    email VARCHAR(500) NOT NULL,
    syntax_valid BOOLEAN DEFAULT false,
    domain_valid BOOLEAN DEFAULT false,
    mx_found BOOLEAN DEFAULT false,
    mx_records JSONB,
    smtp_check_passed BOOLEAN,
    is_disposable BOOLEAN DEFAULT false,
    is_role_based BOOLEAN DEFAULT false,
    is_free_provider BOOLEAN DEFAULT false,
    confidence_score INTEGER DEFAULT 0 CHECK (confidence_score >= 0 AND confidence_score <= 100),
    verification_method VARCHAR(100),
    error_message TEXT,
    verified_at TIMESTAMPTZ DEFAULT NOW(),
    created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX idx_verifications_contact ON email_verifications(contact_id);
CREATE INDEX idx_verifications_confidence ON email_verifications(confidence_score DESC);

-- ==============================================
-- RESEARCH
-- ==============================================
CREATE TABLE research (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    lead_id UUID NOT NULL REFERENCES leads(id) ON DELETE CASCADE,
    summary TEXT,
    services_offered TEXT[],
    pain_points TEXT[],
    opportunities TEXT[],
    tech_stack TEXT[],
    website_issues TEXT[],
    seo_issues TEXT[],
    mobile_issues TEXT[],
    missing_features TEXT[],
    recent_news TEXT,
    employee_count VARCHAR(50),
    social_media JSONB,
    raw_data JSONB,
    ai_model_used VARCHAR(100),
    research_status VARCHAR(50) DEFAULT 'pending' CHECK (research_status IN (
        'pending', 'in_progress', 'completed', 'failed'
    )),
    researched_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX idx_research_lead ON research(lead_id);
CREATE INDEX idx_research_status ON research(research_status);

-- ==============================================
-- RESEARCH EVIDENCE
-- ==============================================
CREATE TABLE research_evidence (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    research_id UUID NOT NULL REFERENCES research(id) ON DELETE CASCADE,
    evidence_type VARCHAR(100) NOT NULL CHECK (evidence_type IN (
        'website_screenshot', 'page_content', 'directory_listing',
        'social_media', 'news_article', 'job_posting', 'technical_analysis',
        'ai_analysis', 'manual_note'
    )),
    title VARCHAR(500),
    content TEXT,
    source_url TEXT,
    is_confirmed BOOLEAN DEFAULT false,
    captured_at TIMESTAMPTZ DEFAULT NOW(),
    created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX idx_evidence_research ON research_evidence(research_id);
CREATE INDEX idx_evidence_type ON research_evidence(evidence_type);

-- ==============================================
-- EMAIL CAMPAIGNS
-- ==============================================
CREATE TABLE email_campaigns (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    contact_id UUID NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
    lead_id UUID NOT NULL REFERENCES leads(id) ON DELETE CASCADE,
    campaign_name VARCHAR(500),
    service_template VARCHAR(255),
    status VARCHAR(50) DEFAULT 'draft' CHECK (status IN (
        'draft', 'pending_approval', 'approved', 'sending', 'sent',
        'delivered', 'opened', 'replied', 'bounced', 'failed',
        'cancelled', 'paused'
    )),
    personalization_data JSONB,
    total_emails_planned INTEGER DEFAULT 1,
    total_emails_sent INTEGER DEFAULT 0,
    is_auto_send BOOLEAN DEFAULT false,
    approved_by UUID REFERENCES users(id),
    approved_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX idx_campaigns_contact ON email_campaigns(contact_id);
CREATE INDEX idx_campaigns_lead ON email_campaigns(lead_id);
CREATE INDEX idx_campaigns_status ON email_campaigns(status);
CREATE INDEX idx_campaigns_created ON email_campaigns(created_at DESC);

-- ==============================================
-- EMAIL MESSAGES
-- ==============================================
CREATE TABLE email_messages (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    campaign_id UUID NOT NULL REFERENCES email_campaigns(id) ON DELETE CASCADE,
    contact_id UUID NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
    email_type VARCHAR(50) NOT NULL CHECK (email_type IN (
        'initial', 'follow_up_1', 'follow_up_2', 'follow_up_3'
    )),
    subject VARCHAR(1000) NOT NULL,
    body TEXT NOT NULL,
    body_html TEXT,
    from_name VARCHAR(255),
    from_email VARCHAR(500),
    to_email VARCHAR(500) NOT NULL,
    message_id VARCHAR(500),
    in_reply_to VARCHAR(500),
    references_header TEXT,
    status VARCHAR(50) DEFAULT 'draft' CHECK (status IN (
        'draft', 'pending_approval', 'approved', 'queued', 'sending',
        'sent', 'delivered', 'opened', 'replied', 'bounced', 'failed'
    )),
    ai_model_used VARCHAR(100),
    ai_prompt_version VARCHAR(50),
    smtp_response TEXT,
    error_message TEXT,
    scheduled_at TIMESTAMPTZ,
    sent_at TIMESTAMPTZ,
    delivered_at TIMESTAMPTZ,
    opened_at TIMESTAMPTZ,
    replied_at TIMESTAMPTZ,
    bounced_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX idx_messages_campaign ON email_messages(campaign_id);
CREATE INDEX idx_messages_contact ON email_messages(contact_id);
CREATE INDEX idx_messages_status ON email_messages(status);
CREATE INDEX idx_messages_type ON email_messages(email_type);
CREATE INDEX idx_messages_message_id ON email_messages(message_id);
CREATE INDEX idx_messages_sent ON email_messages(sent_at DESC);
CREATE INDEX idx_messages_scheduled ON email_messages(scheduled_at) WHERE status = 'queued';

-- ==============================================
-- FOLLOW-UP SCHEDULES
-- ==============================================
CREATE TABLE follow_up_schedules (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    campaign_id UUID NOT NULL REFERENCES email_campaigns(id) ON DELETE CASCADE,
    contact_id UUID NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
    email_type VARCHAR(50) NOT NULL CHECK (email_type IN (
        'follow_up_1', 'follow_up_2', 'follow_up_3'
    )),
    scheduled_date TIMESTAMPTZ NOT NULL,
    status VARCHAR(50) DEFAULT 'scheduled' CHECK (status IN (
        'scheduled', 'generating', 'ready', 'sending', 'sent',
        'cancelled', 'skipped', 'failed'
    )),
    cancel_reason VARCHAR(255),
    message_id UUID REFERENCES email_messages(id),
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX idx_followups_campaign ON follow_up_schedules(campaign_id);
CREATE INDEX idx_followups_scheduled ON follow_up_schedules(scheduled_date) WHERE status = 'scheduled';
CREATE INDEX idx_followups_status ON follow_up_schedules(status);

-- ==============================================
-- REPLIES
-- ==============================================
CREATE TABLE replies (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    campaign_id UUID REFERENCES email_campaigns(id) ON DELETE SET NULL,
    message_id UUID REFERENCES email_messages(id) ON DELETE SET NULL,
    contact_id UUID REFERENCES contacts(id) ON DELETE SET NULL,
    lead_id UUID REFERENCES leads(id) ON DELETE SET NULL,
    from_email VARCHAR(500) NOT NULL,
    from_name VARCHAR(500),
    subject VARCHAR(1000),
    body_text TEXT,
    body_html TEXT,
    raw_headers JSONB,
    imap_message_id VARCHAR(500),
    in_reply_to VARCHAR(500),
    references_header TEXT,
    classification VARCHAR(50) CHECK (classification IN (
        'positive', 'negative', 'interested', 'not_interested',
        'more_info', 'pricing_request', 'meeting_request',
        'out_of_office', 'unsubscribe', 'bounce', 'spam', 'unknown'
    )),
    sentiment VARCHAR(50) CHECK (sentiment IN ('positive', 'neutral', 'negative')),
    has_meeting_intent BOOLEAN DEFAULT false,
    ai_summary TEXT,
    ai_model_used VARCHAR(100),
    is_auto_reply BOOLEAN DEFAULT false,
    is_processed BOOLEAN DEFAULT false,
    received_at TIMESTAMPTZ NOT NULL,
    processed_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX idx_replies_campaign ON replies(campaign_id);
CREATE INDEX idx_replies_contact ON replies(contact_id);
CREATE INDEX idx_replies_classification ON replies(classification);
CREATE INDEX idx_replies_received ON replies(received_at DESC);
CREATE INDEX idx_replies_unprocessed ON replies(is_processed) WHERE is_processed = false;
CREATE INDEX idx_replies_imap_id ON replies(imap_message_id);

-- ==============================================
-- MEETINGS
-- ==============================================
CREATE TABLE meetings (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    reply_id UUID REFERENCES replies(id) ON DELETE SET NULL,
    contact_id UUID REFERENCES contacts(id) ON DELETE SET NULL,
    lead_id UUID REFERENCES leads(id) ON DELETE SET NULL,
    campaign_id UUID REFERENCES email_campaigns(id) ON DELETE SET NULL,
    contact_name VARCHAR(500),
    contact_email VARCHAR(500),
    company_name VARCHAR(500),
    proposed_dates JSONB,
    confirmed_date TIMESTAMPTZ,
    time_zone VARCHAR(100),
    meeting_type VARCHAR(100),
    meeting_link TEXT,
    location TEXT,
    notes TEXT,
    status VARCHAR(50) DEFAULT 'detected' CHECK (status IN (
        'detected', 'proposed', 'confirmed', 'rescheduled',
        'completed', 'cancelled', 'no_show'
    )),
    detection_evidence TEXT,
    calendar_event_id VARCHAR(500),
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX idx_meetings_contact ON meetings(contact_id);
CREATE INDEX idx_meetings_status ON meetings(status);
CREATE INDEX idx_meetings_confirmed ON meetings(confirmed_date) WHERE confirmed_date IS NOT NULL;
CREATE INDEX idx_meetings_lead ON meetings(lead_id);

-- ==============================================
-- NOTIFICATIONS
-- ==============================================
CREATE TABLE notifications (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    type VARCHAR(100) NOT NULL CHECK (type IN (
        'new_lead', 'qualified_lead', 'positive_reply', 'negative_reply',
        'meeting_request', 'meeting_confirmed', 'meeting_cancelled',
        'email_bounced', 'smtp_error', 'workflow_failure',
        'daily_report', 'system_alert'
    )),
    title VARCHAR(500) NOT NULL,
    body TEXT,
    payload JSONB,
    reference_type VARCHAR(100),
    reference_id UUID,
    notified_emails TEXT[] NOT NULL,
    delivery_status VARCHAR(50) DEFAULT 'pending' CHECK (delivery_status IN (
        'pending', 'sent', 'failed', 'skipped'
    )),
    error_message TEXT,
    sent_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX idx_notifications_type ON notifications(type);
CREATE INDEX idx_notifications_status ON notifications(delivery_status);
CREATE INDEX idx_notifications_created ON notifications(created_at DESC);

-- ==============================================
-- EMAIL SUPPRESSIONS
-- ==============================================
CREATE TABLE email_suppressions (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    email VARCHAR(500) NOT NULL,
    domain VARCHAR(500),
    reason VARCHAR(100) NOT NULL CHECK (reason IN (
        'unsubscribe', 'bounce_hard', 'bounce_soft', 'complaint',
        'manual', 'invalid', 'role_based', 'disposable'
    )),
    source VARCHAR(255),
    suppressed_at TIMESTAMPTZ DEFAULT NOW(),
    created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE UNIQUE INDEX idx_suppressions_email ON email_suppressions(email);
CREATE INDEX idx_suppressions_domain ON email_suppressions(domain);

-- ==============================================
-- WORKFLOW EXECUTIONS
-- ==============================================
CREATE TABLE workflow_executions (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    workflow_name VARCHAR(255) NOT NULL,
    workflow_id VARCHAR(255),
    execution_id VARCHAR(255),
    status VARCHAR(50) DEFAULT 'running' CHECK (status IN (
        'running', 'completed', 'failed', 'cancelled'
    )),
    trigger_type VARCHAR(100),
    input_data JSONB,
    output_data JSONB,
    error_message TEXT,
    items_processed INTEGER DEFAULT 0,
    started_at TIMESTAMPTZ DEFAULT NOW(),
    completed_at TIMESTAMPTZ,
    duration_ms INTEGER,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX idx_executions_workflow ON workflow_executions(workflow_name);
CREATE INDEX idx_executions_status ON workflow_executions(status);
CREATE INDEX idx_executions_started ON workflow_executions(started_at DESC);

-- ==============================================
-- ACTIVITY LOGS
-- ==============================================
CREATE TABLE activity_logs (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    user_id UUID REFERENCES users(id) ON DELETE SET NULL,
    action VARCHAR(255) NOT NULL,
    entity_type VARCHAR(100),
    entity_id UUID,
    details JSONB,
    ip_address INET,
    user_agent TEXT,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX idx_activity_entity ON activity_logs(entity_type, entity_id);
CREATE INDEX idx_activity_user ON activity_logs(user_id);
CREATE INDEX idx_activity_created ON activity_logs(created_at DESC);
CREATE INDEX idx_activity_action ON activity_logs(action);

-- ==============================================
-- SETTINGS
-- ==============================================
CREATE TABLE settings (
    key VARCHAR(255) PRIMARY KEY,
    value JSONB NOT NULL,
    description TEXT,
    is_encrypted BOOLEAN DEFAULT false,
    updated_by UUID REFERENCES users(id),
    updated_at TIMESTAMPTZ DEFAULT NOW(),
    created_at TIMESTAMPTZ DEFAULT NOW()
);

-- ==============================================
-- INTEGRATIONS
-- ==============================================
CREATE TABLE integrations (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    name VARCHAR(255) NOT NULL,
    type VARCHAR(100) NOT NULL CHECK (type IN (
        'smtp', 'imap', 'ollama', 'n8n', 'calendar', 'webhook', 'other'
    )),
    config JSONB NOT NULL DEFAULT '{}',
    is_active BOOLEAN DEFAULT false,
    last_tested_at TIMESTAMPTZ,
    last_test_result VARCHAR(50),
    last_error TEXT,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX idx_integrations_type ON integrations(type);

-- ==============================================
-- SENDING RATE TRACKING
-- ==============================================
CREATE TABLE email_send_log (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    message_id UUID REFERENCES email_messages(id),
    to_email VARCHAR(500) NOT NULL,
    to_domain VARCHAR(500) NOT NULL,
    status VARCHAR(50) NOT NULL,
    sent_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX idx_send_log_domain_time ON email_send_log(to_domain, sent_at DESC);
CREATE INDEX idx_send_log_sent ON email_send_log(sent_at DESC);

-- ==============================================
-- UPDATED_AT TRIGGER
-- ==============================================
CREATE OR REPLACE FUNCTION update_updated_at()
RETURNS TRIGGER AS $$
BEGIN
    NEW.updated_at = NOW();
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_users_updated BEFORE UPDATE ON users FOR EACH ROW EXECUTE FUNCTION update_updated_at();
CREATE TRIGGER trg_leads_updated BEFORE UPDATE ON leads FOR EACH ROW EXECUTE FUNCTION update_updated_at();
CREATE TRIGGER trg_contacts_updated BEFORE UPDATE ON contacts FOR EACH ROW EXECUTE FUNCTION update_updated_at();
CREATE TRIGGER trg_research_updated BEFORE UPDATE ON research FOR EACH ROW EXECUTE FUNCTION update_updated_at();
CREATE TRIGGER trg_campaigns_updated BEFORE UPDATE ON email_campaigns FOR EACH ROW EXECUTE FUNCTION update_updated_at();
CREATE TRIGGER trg_messages_updated BEFORE UPDATE ON email_messages FOR EACH ROW EXECUTE FUNCTION update_updated_at();
CREATE TRIGGER trg_followups_updated BEFORE UPDATE ON follow_up_schedules FOR EACH ROW EXECUTE FUNCTION update_updated_at();
CREATE TRIGGER trg_meetings_updated BEFORE UPDATE ON meetings FOR EACH ROW EXECUTE FUNCTION update_updated_at();
CREATE TRIGGER trg_integrations_updated BEFORE UPDATE ON integrations FOR EACH ROW EXECUTE FUNCTION update_updated_at();

-- ==============================================
-- DEFAULT SETTINGS
-- ==============================================
INSERT INTO settings (key, value, description) VALUES
('follow_up_intervals', '{"follow_up_1": 3, "follow_up_2": 7, "follow_up_3": 14}', 'Follow-up intervals in days'),
('daily_email_limit', '50', 'Maximum emails per day'),
('per_domain_hourly_limit', '5', 'Maximum emails per domain per hour'),
('auto_send_enabled', 'false', 'Whether to auto-send approved campaigns'),
('notification_preferences', '{"new_lead": false, "qualified_lead": true, "positive_reply": true, "meeting_request": true, "meeting_confirmed": true, "email_bounced": true, "workflow_failure": true, "daily_report": true}', 'Which notifications to send'),
('working_hours', '{"start": "09:00", "end": "18:00", "timezone": "UTC", "days": [1,2,3,4,5]}', 'Sending window'),
('email_signature', '""', 'Default email signature'),
('company_info', '{"name": "", "website": "", "services": []}', 'Sender company information'),
('ollama_config', '{"model": "mistral", "temperature": 0.7, "max_tokens": 2048}', 'Ollama model configuration');

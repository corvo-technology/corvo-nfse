import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Referral program. The four tables belong to a person, not to a workspace, so their RLS is by
 * signed-in user: a person reads only their own rows (`app.current_auth_user_id`) and every write
 * goes through the system context of the module. A referred person cannot read the row about them.
 *
 * `payment_intents` gains what the commission needs, written in the same statement that confirms
 * or reverses the payment, so a commission can be late but never lost.
 */
export class CreateReferrals1797200000000 implements MigrationInterface {
  private schema(runner: QueryRunner): string {
    const options = runner.connection.options;
    return runner.connection.driver.escape(
      'schema' in options ? (options.schema ?? 'corvo') : 'corvo',
    );
  }

  async up(runner: QueryRunner): Promise<void> {
    const s = this.schema(runner);
    await runner.query(`CREATE TABLE ${s}.referral_participants (
      auth_user_id uuid PRIMARY KEY,
      code varchar(16) NOT NULL,
      terms_version varchar(20) NOT NULL,
      terms_accepted_at timestamptz NOT NULL,
      acceptances jsonb NOT NULL DEFAULT '[]'::jsonb,
      pix_key_enc text,
      pix_key_mask varchar(160),
      created_at timestamptz NOT NULL DEFAULT now(),
      CONSTRAINT uq_referral_participants_code UNIQUE (code)
    )`);
    await runner.query(`CREATE TABLE ${s}.referrals (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      referrer_user_id uuid NOT NULL,
      referred_user_id uuid NOT NULL,
      first_payment_at timestamptz,
      first_plan_payment_id uuid,
      created_at timestamptz NOT NULL DEFAULT now(),
      CONSTRAINT uq_referrals_referred UNIQUE (referred_user_id),
      CONSTRAINT ck_referrals_not_self CHECK (referrer_user_id <> referred_user_id)
    )`);
    await runner.query(
      `CREATE INDEX idx_referrals_referrer ON ${s}.referrals (referrer_user_id, created_at DESC)`,
    );
    await runner.query(`CREATE TABLE ${s}.referral_payouts (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      referrer_user_id uuid NOT NULL,
      amount_cents integer NOT NULL,
      pix_key_enc text NOT NULL,
      pix_key_mask varchar(160) NOT NULL,
      status varchar(10) NOT NULL DEFAULT 'requested',
      idempotency_key varchar(200) NOT NULL,
      reject_reason varchar(500),
      requested_at timestamptz NOT NULL DEFAULT now(),
      decided_at timestamptz,
      decided_by uuid,
      CONSTRAINT uq_referral_payouts_key UNIQUE (referrer_user_id, idempotency_key),
      CONSTRAINT ck_referral_payouts_amount CHECK (amount_cents > 0),
      CONSTRAINT ck_referral_payouts_status CHECK (status IN ('requested', 'paid', 'rejected'))
    )`);
    await runner.query(
      `CREATE UNIQUE INDEX uq_referral_payouts_open ON ${s}.referral_payouts (referrer_user_id) WHERE status = 'requested'`,
    );
    await runner.query(`CREATE TABLE ${s}.referral_commissions (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      referral_id uuid NOT NULL,
      referrer_user_id uuid NOT NULL,
      referred_user_id uuid NOT NULL,
      payment_intent_id uuid NOT NULL,
      kind varchar(20) NOT NULL,
      base_cents integer NOT NULL,
      first_percent smallint NOT NULL,
      recurring_percent smallint NOT NULL,
      amount_cents integer NOT NULL,
      reversed_cents integer NOT NULL DEFAULT 0,
      paid_at timestamptz NOT NULL,
      available_at timestamptz NOT NULL,
      payout_id uuid,
      cancelled_at timestamptz,
      cancel_reason varchar(500),
      created_at timestamptz NOT NULL DEFAULT now(),
      CONSTRAINT fk_referral_commissions_referral FOREIGN KEY (referral_id) REFERENCES ${s}.referrals (id) ON DELETE CASCADE,
      CONSTRAINT fk_referral_commissions_payout FOREIGN KEY (payout_id) REFERENCES ${s}.referral_payouts (id),
      CONSTRAINT uq_referral_commissions_payment UNIQUE (payment_intent_id),
      CONSTRAINT ck_referral_commissions_kind CHECK (kind IN ('first_monthly', 'renewal', 'annual', 'avulso')),
      CONSTRAINT ck_referral_commissions_amount CHECK (amount_cents > 0 AND reversed_cents BETWEEN 0 AND amount_cents)
    )`);
    await runner.query(
      `CREATE INDEX idx_referral_commissions_referrer ON ${s}.referral_commissions (referrer_user_id, paid_at DESC)`,
    );

    const system = "current_setting('app.system_context', true) = 'on'";
    const user = "current_setting('app.current_auth_user_id', true)";
    for (const [table, owner] of [
      ['referral_participants', 'auth_user_id'],
      ['referrals', 'referrer_user_id'],
      ['referral_payouts', 'referrer_user_id'],
      ['referral_commissions', 'referrer_user_id'],
    ]) {
      await runner.query(`ALTER TABLE ${s}.${table} ENABLE ROW LEVEL SECURITY`);
      await runner.query(`ALTER TABLE ${s}.${table} FORCE ROW LEVEL SECURITY`);
      await runner.query(
        `CREATE POLICY tenant_isolation_policy ON ${s}.${table} USING (${system}) WITH CHECK (${system})`,
      );
      await runner.query(
        `CREATE POLICY account_owner_read_policy ON ${s}.${table} FOR SELECT USING (${owner}::text = ${user})`,
      );
    }

    await runner.query(`ALTER TABLE ${s}.payment_intents
      ADD COLUMN paid_cents integer,
      ADD COLUMN refunded_cents integer NOT NULL DEFAULT 0,
      ADD COLUMN referral_eligible boolean,
      ADD COLUMN referral_rules jsonb,
      ADD COLUMN referral_sync boolean NOT NULL DEFAULT false`);
    await runner.query(
      `CREATE INDEX idx_payment_intents_referral_sync ON ${s}.payment_intents (paid_at) WHERE referral_sync`,
    );
  }

  async down(runner: QueryRunner): Promise<void> {
    const s = this.schema(runner);
    await runner.query(
      `DROP INDEX IF EXISTS ${s}.idx_payment_intents_referral_sync`,
    );
    await runner.query(`ALTER TABLE ${s}.payment_intents
      DROP COLUMN paid_cents,
      DROP COLUMN refunded_cents,
      DROP COLUMN referral_eligible,
      DROP COLUMN referral_rules,
      DROP COLUMN referral_sync`);
    await runner.query(`DROP TABLE IF EXISTS ${s}.referral_commissions`);
    await runner.query(`DROP TABLE IF EXISTS ${s}.referral_payouts`);
    await runner.query(`DROP TABLE IF EXISTS ${s}.referrals`);
    await runner.query(`DROP TABLE IF EXISTS ${s}.referral_participants`);
  }
}

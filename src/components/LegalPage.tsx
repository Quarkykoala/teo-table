/**
 * /privacy and /terms. The privacy notice describes what the code does, so change both together
 * (specs/008-compliance.md lists the retention rules), and raise TERMS_VERSION when it matters.
 */

import { useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import { getOperator } from '../api';
import { MINIMUM_AGE, TERMS_VERSION } from '../legal';
import type { OperatorInfo } from '../types';

const UPDATED = new Date(`${TERMS_VERSION}T00:00:00Z`).toLocaleDateString('en-GB', {
  day: 'numeric',
  month: 'long',
  year: 'numeric',
  timeZone: 'UTC',
});

function Contact({ operator }: { operator: OperatorInfo | null }) {
  if (!operator) {
    return <p>Loading contact details…</p>;
  }
  return (
    <p>
      TwoTable is run by {operator.name ?? 'the TwoTable team'}.{' '}
      {operator.contactEmail ? (
        <>
          Write to{' '}
          <a className="text-link" href={`mailto:${operator.contactEmail}`}>
            {operator.contactEmail}
          </a>
          .
        </>
      ) : (
        'A contact address hasn’t been added yet.'
      )}
    </p>
  );
}

function Privacy({ operator }: { operator: OperatorInfo | null }) {
  return (
    <>
      <p>
        The short version: we store what you write and what we need to sign you in and keep people safe. There are no
        adverts, no analytics{operator?.mapReading === false ? ' and no AI reading your words' : ''}, and we don’t sell your
        data.{operator?.mapReading ? ' AI reads your words only if you say yes to that on your Identity Map. It is off until you do, and it never sees private chats, table answers or anonymous posts.' : ''}
      </p>

      <h2>Who we are</h2>
      <Contact operator={operator} />

      <h2>If you only read</h2>
      <p>
        We don’t create a record of you. Our server uses your IP address for a moment to stop abuse and doesn’t save it
        in our database. Our hosting company may keep its own short-term request logs.
      </p>

      <h2>If you’re a member</h2>
      <ul>
        <li>
          <strong>Your account:</strong> the name you choose, when you joined, who invited you, when you confirmed you
          are {MINIMUM_AGE} or older, and which terms you accepted. We don’t ask for your birth date.
        </li>
        <li>
          <strong>Signing in:</strong> your passkey’s public key and a label such as “iPhone”. Your face, fingerprint
          and screen lock never leave your device. Recovery codes and sessions are stored only as one-way hashes.
        </li>
        <li>
          <strong>What you write:</strong> prompts, answers, table answers and room messages, with how long they took
          and roughly how much was typed or spoken. That is how we check that a person wrote them.
        </li>
        <li>
          <strong>Anonymous posts:</strong> other people don’t see your name. We still store which account wrote them,
          and the people who run TwoTable can look that up when they need to deal with a problem.
        </li>
        <li>
          <strong>Your country, for Table for two:</strong> we suggest one from your IP address, looked up on our own
          server and not saved. We store only the country you confirm. Your partner sees it as a flag.
        </li>
        <li>
          <strong>Your Identity Map, if you make one:</strong> short quotes from your answers and from what you
          post on the wall under your name, the sentence around each one,
          when you added it, how often it has come up, which questions you answered, and a hidden topic label we match on.
          We don’t keep your full answers to map questions. Anonymous posts, table answers and room messages never go on
          a map. What you choose to put on a map can say
          personal things about you, so leave out anything you wouldn’t want a stranger to read.
        </li>
        {operator?.mapReading ? <li>
          <strong>If you say yes to “Let AI read what I write”:</strong> we send words of yours to Google’s Gemini, through
          a service called OpenRouter. We send your full answers to map questions, the quotes on your map, and what you
          post on the wall under your name, earlier posts too. We use it to choose quotes for your map, connect them, pick
          your next question, find what you have in common with other members who said yes, and suggest questions on the
          wall. For that, your words can be sent together with theirs. It only picks and scores; it never writes anything.
          We don’t add your name, and we never send room messages, table answers, questions from the nightly drop or
          anonymous posts. We keep when you said yes and which wording you saw.
        </li> : null}
        {operator?.mapReading ? <li>
          <strong>Turning that off:</strong> it is off unless you turn it on, and everything works without it. You can turn
          it off on your Identity Map at any time. We then stop sending your words and delete what it worked out about you:
          your topics, what it found you share with others, how it connected your map, and the question it chose for you. Your map and
          its quotes stay. We can’t take back what was already sent.
        </li> : null}
        <li>
          <strong>Safety:</strong> reports you make or receive, and people you ask not to be paired with. We don’t tell
          someone who reported or blocked them.
        </li>
      </ul>

      <h2>Tables, rooms and the compatibility score</h2>
      <p>
        The score is simple arithmetic: how many words two answers share, and how close they are in length. It isn’t a
        personality profile, and it doesn’t decide who you meet or whether a room opens.
      </p>
      <p>
        Rooms are private from other members, but they are not end-to-end encrypted. If a room is reported, the people
        who run TwoTable can read its messages.
      </p>

      <h2>The Identity Map and the nightly drop</h2>
      <p>
        If you save a seat, a program pairs you with whoever shares the rarest things on your map. The pairing is {operator?.mapReading ? 'a word list and arithmetic. If you both said yes to “Let AI read what I write”, AI also scores how much your quotes have in common. If only one of you did, it doesn’t.' : 'a word list and arithmetic, not AI.'} That person sees your country, up to three quotes you have in common and one thing only you
        said. They don’t see your name or the rest of your map, but words you also posted on the wall can be found there,
        next to your name. You don’t have to talk to them, and you can take things
        off your map or delete it at any time.
      </p>
      <p>
        An overlap link is off until you make one. Anyone who has it sees your name and can compare their own answers
        with your map, which shows them quotes from it. If you answer someone else’s link, your answers are compared once
        and not saved.{operator?.mapReading ? ' AI never reads them. It only helps when you use your own map and you both said yes.' : ''}
      </p>

      <h2>If you join the waitlist</h2>
      <p>
        We store your email address and any note you add, and use them only to send you an invite. Every invite email has
        an unsubscribe link.
      </p>

      <h2>Speaking and listening</h2>
      <p>
        Speak turns your voice into text on your own device; we never receive the recording. The first time, your browser
        may download the speech model from Hugging Face, which will see your IP address. Listen uses the voices in your
        browser or device, and some browsers send the text to their own maker to read it aloud.
      </p>

      <h2>Cookies and storage</h2>
      <p>
        We set one cookie, to keep you signed in for up to 180 days. Your browser also keeps small items for the site to
        work, such as an unfinished draft. None of it tracks you, so there is no cookie banner.
      </p>

      <h2>Who else handles your data</h2>
      <ul>
        <li>Railway hosts the site and its database, in Singapore.</li>
        <li>Resend delivers our waitlist invites, so it receives the address we are writing to and the email itself.</li>
        {operator?.mapReading ? (
          <li>
            OpenRouter passes the words described above to Google, whose Gemini reads them. We only allow Google’s own
            servers, and ask that what we send is not collected. This is only for members who said yes to “Let AI read
            what I write”.
          </li>
        ) : null}
        <li>We may hand over data when the law requires it, or to protect someone from serious harm.</li>
      </ul>

      <h2>How long we keep it</h2>
      <ul>
        <li>Wall posts: until you delete them or your account.</li>
        <li>Room messages: 7 days after the room closes.</li>
        <li>Table answers, and what each of you was shown at a nightly drop: 30 days.</li>
        <li>Your Identity Map: until you change it, delete it or delete your account.</li>
        {operator?.mapReading ? <li>What AI worked out about you: until you turn that off, or delete your map or account.</li> : null}
        <li>Table answers and room messages that were reported: up to 180 days after the last report.</li>
        <li>
          Waitlist emails: 30 days after you join, unsubscribe or let an invite expire, or 12 months if you were never
          invited. If you unsubscribe we keep a one-way code made from your address, so we don’t email you again.
        </li>
        <li>Backup copies can hold deleted data for a while, until those copies are deleted too.</li>
      </ul>

      <h2>Your choices</h2>
      <p>
        Under{' '}
        <a className="text-link" href="/#/me">
          My posts
        </a>{' '}
        you can delete single posts, download your data or delete your account. After you delete it, we keep an empty
        record with a random number, dates and who invited it, plus any reports you made about other people.
      </p>
      <p>
        We use your data to run the service you signed up for, to keep people safe and, for the waitlist, because you
        asked us to. Depending on where you live, you may also have the right to correct your data, object to how it is
        used, or complain to your data protection authority. If you can’t sign in, write to us.
      </p>

      <h2>Age</h2>
      <p>
        TwoTable is for people aged {MINIMUM_AGE} and over. If you think a member is younger, tell us and we will look
        into it.
      </p>
    </>
  );
}

function Terms({ operator }: { operator: OperatorInfo | null }) {
  return (
    <>
      <p>These are the rules for using TwoTable. By joining, you agree to them.</p>

      <h2>Who can join</h2>
      <p>
        You must be {MINIMUM_AGE} or older and have an invite. Keep your account to yourself. If we find out that you are
        under {MINIMUM_AGE}, we will close it.
      </p>

      <h2>House rules</h2>
      <ul>
        <li>Write it yourself. Don’t post text made by AI or copied from someone else.</li>
        <li>No harassment, threats, hate, or pressure to continue a conversation someone wants to end.</li>
        <li>No sexual content involving anyone under {MINIMUM_AGE}, ever. We may report it to the authorities.</li>
        <li>No unwanted sexual messages, no scams, no asking for money, no selling.</li>
        <li>Don’t share other people’s private details, or try to work out who an anonymous person is.</li>
        <li>Don’t break the law, pretend to be someone else, or use bots.</li>
      </ul>

      <h2>Tables and rooms</h2>
      <p>
        You’ll be talking to someone you don’t know, and we don’t check who members are. A room opens only if you both say
        yes, or both ask a question at the nightly drop, and either of you can leave at any time without giving a reason. Links and contact details are blocked in
        rooms. Think carefully before you share anything that identifies you, and never send money.
      </p>
      <p>The compatibility score is for fun. It isn’t advice about a person.</p>

      <h2>Reporting a problem</h2>
      <p>
        Use Report on a post, at a table or in a room. You don’t need an account to write to us about something illegal
        or harmful; say where it is and what is wrong. If someone is in immediate danger, contact your local emergency
        services first.
      </p>
      <Contact operator={operator} />

      <h2>What we can do</h2>
      <p>
        Posts reported by several people are hidden automatically, and members reported by several people can’t take
        tables or use rooms. We can remove posts and close accounts that break these rules. If you think we got it wrong,
        write to us and ask for another look.
      </p>

      <h2>Your words</h2>
      <p>
        What you write stays yours. You give us permission to store it and show it on TwoTable for as long as it is
        posted. Anyone can read the wall, including people without an account.
      </p>

      <h2>Leaving</h2>
      <p>
        You can delete your account at any time under{' '}
        <a className="text-link" href="/#/me">
          My posts
        </a>
        . The{' '}
        <a className="text-link" href="/privacy">
          Privacy notice
        </a>{' '}
        says what is kept afterwards.
      </p>

      <h2>No guarantees</h2>
      <p>
        We try to keep TwoTable working and safe, but we can’t promise it will always be available or that every member
        will behave well. Nothing here takes away rights the law gives you.
      </p>

      <h2>Changes</h2>
      <p>If we change these terms in a way that matters, we will ask you to agree again before you post.</p>
    </>
  );
}

export function LegalPage({ page }: { page: 'privacy' | 'terms' }) {
  const [operator, setOperator] = useState<OperatorInfo | null>(null);
  const title = page === 'privacy' ? 'Privacy notice' : 'Terms';

  useEffect(() => {
    let cancelled = false;
    getOperator()
      .catch((): OperatorInfo => ({ name: null, contactEmail: null, mapReading: true }))
      .then((info) => {
        if (!cancelled) {
          setOperator(info);
        }
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    const previous = document.title;
    document.title = `${title} — TwoTable`;
    return () => {
      document.title = previous;
    };
  }, [title]);

  const body: ReactNode = page === 'privacy' ? <Privacy operator={operator} /> : <Terms operator={operator} />;
  return (
    <article className="wall-column legal-page">
      <h1 className="page-title">{title}</h1>
      <p className="page-subtitle">Last updated {UPDATED}</p>
      {body}
    </article>
  );
}

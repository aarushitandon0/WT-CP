import React, { useEffect, useRef, useState } from "react";
import { Field, Link, go } from "./ui";
import { dateLabel, money } from "./data";
import { api, listing, media, useResource } from "./api";

const PAGE = 20;
const IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp"];
const MAX_IMAGE = 2 * 1024 * 1024;
const ROLE = { store: "Store", provider: "Tailor", admin: "Thryft team" };

// Community feed: finds, styling and shop news from shoppers and stores.
export function Community({ profile, tag }) {
  const [posts, setPosts] = useState([]),
    [done, setDone] = useState(false),
    [loading, setLoading] = useState(true),
    [error, setError] = useState("");
  // Reloads from the first page whenever the viewer changes (likedByMe).
  async function load(offset = 0) {
    setLoading(true);
    setError("");
    try {
      const rows = await api("/api/posts?limit=" + PAGE + "&offset=" + offset);
      setPosts((prev) => (offset ? [...prev, ...rows] : rows));
      setDone(rows.length < PAGE);
    } catch (e) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  }
  useEffect(() => {
    load(0);
  }, [profile?.id]);
  const replace = (post) =>
    setPosts((prev) => prev.map((p) => (p.id === post.id ? post : p)));
  return (
    <main className="community">
      <h1>
        The <em>community.</em>
      </h1>
      <p>Finds, fits and news from shoppers and stores across Pune and Mumbai.</p>
      {profile ? (
        <Composer
          tag={tag}
          onPosted={(post) => {
            setPosts((prev) => [post, ...prev]);
            if (tag) go("community");
          }}
        />
      ) : (
        <p role="status">
          <Link to="signin">Sign in</Link> to post, like and comment.
        </p>
      )}
      {posts.map((p) => (
        <Post
          key={p.id}
          post={p}
          profile={profile}
          onChange={replace}
          onDelete={() => setPosts((prev) => prev.filter((x) => x.id !== p.id))}
        />
      ))}
      {error && <p role="alert">{error}</p>}
      {loading ? (
        <p role="status">Loading posts…</p>
      ) : !posts.length && !error ? (
        <p>No posts yet. Share the first find.</p>
      ) : (
        !done && (
          <button className="outline" onClick={() => load(posts.length)}>
            Load more
          </button>
        )
      )}
    </main>
  );
}

function Composer({ tag, onPosted }) {
  const [file, setFile] = useState(null),
    [preview, setPreview] = useState(""),
    [status, setStatus] = useState(""),
    [busy, setBusy] = useState(false),
    form = useRef(null);
  const tagged = useResource(tag ? "/api/listings/" + tag : null, listing);
  useEffect(() => () => preview && URL.revokeObjectURL(preview), [preview]);
  function pick(f) {
    if (!f) return;
    if (!IMAGE_TYPES.includes(f.type) || f.size > MAX_IMAGE) {
      setStatus("Choose a JPEG, PNG or WebP image smaller than 2 MB.");
      return;
    }
    setStatus("");
    setFile(f);
    setPreview(URL.createObjectURL(f));
  }
  async function submit(e) {
    e.preventDefault();
    const body = new FormData(e.currentTarget).get("body").trim();
    if (!body) {
      setStatus("Write something to post.");
      return;
    }
    const data = new FormData();
    data.append("body", body);
    if (tag && tagged.data) data.append("listingId", tag);
    if (file) data.append("image", file);
    setBusy(true);
    setStatus("");
    try {
      const post = await api("/api/posts", { method: "POST", form: data });
      form.current.reset();
      setFile(null);
      setPreview("");
      onPosted(post);
    } catch (error) {
      setStatus(error.message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <form className="panel composer" onSubmit={submit} ref={form}>
      <Field label="Share a find, a fit or some news">
        <textarea name="body" maxLength="1000" rows="3" required />
      </Field>
      {tagged.data && (
        <p className="tagged">
          Tagging <strong>{tagged.data.title}</strong> · {tagged.data.store}{" "}
          <Link to="community">Remove tag</Link>
        </p>
      )}
      {preview && <img className="postImage" src={preview} alt="Selected" />}
      <p className="actions">
        <label className="file outline">
          {file ? "Change photo" : "Add photo"}
          <input
            type="file"
            accept="image/jpeg,image/png,image/webp"
            onChange={(e) => {
              pick(e.target.files[0]);
              e.target.value = "";
            }}
          />
        </label>
        {file && (
          <button
            type="button"
            className="outline"
            onClick={() => {
              setFile(null);
              setPreview("");
            }}
          >
            Remove photo
          </button>
        )}
        <button disabled={busy}>Post</button>
      </p>
      {status && <p role="status">{status}</p>}
    </form>
  );
}

function Author({ author }) {
  const label = ROLE[author.role];
  return (
    <strong>
      {author.role === "store" ? (
        <Link to={"store/" + encodeURIComponent(author.name)}>{author.name}</Link>
      ) : (
        author.name
      )}
      {label && <small className="badge">{label}</small>}
    </strong>
  );
}

function Post({ post, profile, onChange, onDelete }) {
  const [open, setOpen] = useState(false),
    [message, setMessage] = useState("");
  const mine = profile?.id === post.author.id;
  const admin = profile?.role === "Admin";
  async function like() {
    if (!profile) {
      go("signin");
      return;
    }
    try {
      onChange(
        await api("/api/posts/" + post.id + "/like", {
          method: post.likedByMe ? "DELETE" : "PUT",
        }),
      );
    } catch (error) {
      setMessage(error.message);
    }
  }
  async function remove() {
    if (!window.confirm("Delete this post?")) return;
    try {
      await api("/api/posts/" + post.id, { method: "DELETE" });
      onDelete();
    } catch (error) {
      setMessage(error.message);
    }
  }
  const tagged = post.listing;
  return (
    <article className="panel post">
      <div className="postHead">
        <Author author={post.author} />
        <small>{dateLabel(post.createdAt)}</small>
      </div>
      <p className="postBody">{post.body}</p>
      {post.image && (
        <img className="postImage" src={media(post.image)} alt="" />
      )}
      {tagged && (
        <Link to={"item/" + tagged.id} className="taggedPiece">
          <img src={media(tagged.image)} alt="" />
          <span>
            <strong>{tagged.title}</strong>
            <small>
              {tagged.store} · {money(tagged.price)}
              {tagged.status === "sold" ? " · Sold" : ""}
            </small>
          </span>
        </Link>
      )}
      <p className="actions">
        <button
          className={post.likedByMe ? "" : "outline"}
          aria-pressed={post.likedByMe}
          onClick={like}
        >
          {post.likedByMe ? "Liked" : "Like"} · {post.likes}
        </button>
        <button className="outline" onClick={() => setOpen((o) => !o)}>
          Comments · {post.comments}
        </button>
        {(mine || admin) && (
          <button className="outline" onClick={remove}>
            Delete
          </button>
        )}
      </p>
      {message && <p role="alert">{message}</p>}
      {open && (
        <Comments
          post={post}
          profile={profile}
          onCount={(n) => onChange({ ...post, comments: n })}
        />
      )}
    </article>
  );
}

function Comments({ post, profile, onCount }) {
  const list = useResource("/api/posts/" + post.id + "/comments?limit=100");
  const [status, setStatus] = useState(""),
    [busy, setBusy] = useState(false);
  const rows = list.data || [];
  const canDelete = (c) =>
    profile &&
    (profile.id === c.author.id ||
      profile.id === post.author.id ||
      profile.role === "Admin");
  async function add(e) {
    e.preventDefault();
    const form = e.currentTarget;
    const body = new FormData(form).get("body").trim();
    if (!body) return;
    setBusy(true);
    setStatus("");
    try {
      await api("/api/posts/" + post.id + "/comments", {
        method: "POST",
        body: { body },
      });
      form.reset();
      onCount(rows.length + 1);
      list.reload();
    } catch (error) {
      setStatus(error.message);
    } finally {
      setBusy(false);
    }
  }
  async function remove(c) {
    try {
      await api("/api/posts/" + post.id + "/comments/" + c.id, {
        method: "DELETE",
      });
      onCount(Math.max(0, rows.length - 1));
      list.reload();
    } catch (error) {
      setStatus(error.message);
    }
  }
  return (
    <section className="comments">
      {list.loading && !list.data && <p role="status">Loading comments…</p>}
      {list.error && <p role="alert">{list.error}</p>}
      {rows.map((c) => (
        <div className="reservation" key={c.id}>
          <Author author={c.author} />
          <span>
            {c.body}
            <br />
            <small>{dateLabel(c.createdAt)}</small>
          </span>
          {canDelete(c) && (
            <button className="outline" onClick={() => remove(c)}>
              Delete
            </button>
          )}
        </div>
      ))}
      {list.data && !rows.length && <p>No comments yet.</p>}
      {profile ? (
        <form className="closetActions" onSubmit={add}>
          <input
            name="body"
            maxLength="500"
            placeholder="Add a comment"
            aria-label="Comment"
            required
          />
          <button disabled={busy}>Comment</button>
        </form>
      ) : (
        <p>
          <Link to="signin">Sign in</Link> to comment.
        </p>
      )}
      {status && <p role="alert">{status}</p>}
    </section>
  );
}

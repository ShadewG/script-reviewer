"use client";

import { useState, useRef, useEffect, useCallback } from "react";

interface Message {
  role: "user" | "assistant";
  content: string;
}

export default function ChatPanel({ reviewId }: { reviewId: string }) {
  const [messages, setMessages] = useState<Message[]>([]);
  const [input, setInput] = useState("");
  const [streaming, setStreaming] = useState(false);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  const scrollToBottom = useCallback(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, []);

  useEffect(scrollToBottom, [messages, scrollToBottom]);

  const sendMessage = async () => {
    const trimmed = input.trim();
    if (!trimmed || streaming) return;

    const userMsg: Message = { role: "user", content: trimmed };
    const newMessages = [...messages, userMsg];
    setMessages(newMessages);
    setInput("");
    setStreaming(true);

    const assistantMsg: Message = { role: "assistant", content: "" };
    setMessages([...newMessages, assistantMsg]);

    try {
      const res = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reviewId, messages: newMessages }),
      });

      if (!res.ok) {
        const err = await res.json();
        throw new Error(err.error || "Chat failed");
      }

      const reader = res.body?.getReader();
      if (!reader) throw new Error("No stream");

      const decoder = new TextDecoder();
      let buffer = "";
      let fullText = "";

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split("\n\n");
        buffer = lines.pop() || "";

        for (const line of lines) {
          if (!line.startsWith("data: ")) continue;
          const payload = line.slice(6);
          if (payload === "[DONE]") break;
          try {
            const data = JSON.parse(payload);
            if (data.text) {
              fullText += data.text;
              setMessages((prev) => {
                const updated = [...prev];
                updated[updated.length - 1] = { role: "assistant", content: fullText };
                return updated;
              });
            }
            if (data.error) throw new Error(data.error);
          } catch {}
        }
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Failed";
      setMessages((prev) => {
        const updated = [...prev];
        updated[updated.length - 1] = { role: "assistant", content: `Error: ${msg}` };
        return updated;
      });
    } finally {
      setStreaming(false);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      sendMessage();
    }
  };

  return (
    <div className="flex flex-col h-[600px] border border-[var(--border)] bg-[var(--bg-surface)]">
      {/* Messages */}
      <div className="flex-1 overflow-y-auto p-4 space-y-3">
        {messages.length === 0 && (
          <div className="text-center py-12">
            <div className="text-sm text-[var(--text-dim)] mb-3">Ask questions about the script and uploaded documents</div>
            <div className="space-y-1.5 text-[10px] text-[var(--text-dim)]">
              <div className="border border-[var(--border)] inline-block px-3 py-1.5 cursor-pointer hover:bg-[var(--bg-elevated)]"
                onClick={() => setInput("Is the claim on line 19 supported by any of the uploaded documents?")}>
                &quot;Is the claim on line 19 supported by the documents?&quot;
              </div>
              <br />
              <div className="border border-[var(--border)] inline-block px-3 py-1.5 cursor-pointer hover:bg-[var(--bg-elevated)]"
                onClick={() => setInput("Can you search the police report for any mention of the suspect fleeing?")}>
                &quot;Search the police report for mention of the suspect fleeing&quot;
              </div>
              <br />
              <div className="border border-[var(--border)] inline-block px-3 py-1.5 cursor-pointer hover:bg-[var(--bg-elevated)]"
                onClick={() => setInput("Which flags could be lowered based on evidence in the uploaded documents?")}>
                &quot;Which flags could be lowered based on the uploaded documents?&quot;
              </div>
            </div>
          </div>
        )}
        {messages.map((msg, i) => (
          <div key={i} className={`flex ${msg.role === "user" ? "justify-end" : "justify-start"}`}>
            <div
              className={`max-w-[85%] p-3 text-sm leading-relaxed ${
                msg.role === "user"
                  ? "bg-[var(--bg-elevated)] border border-[var(--border)] text-[var(--text)]"
                  : "text-[var(--text)]"
              }`}
            >
              {msg.role === "assistant" ? (
                <div className="whitespace-pre-wrap">
                  {msg.content || (streaming && i === messages.length - 1 ? (
                    <span className="text-[var(--text-dim)] animate-pulse">Thinking...</span>
                  ) : null)}
                </div>
              ) : (
                <div className="whitespace-pre-wrap">{msg.content}</div>
              )}
            </div>
          </div>
        ))}
        <div ref={messagesEndRef} />
      </div>

      {/* Input */}
      <div className="border-t border-[var(--border)] p-3">
        <div className="flex gap-2">
          <textarea
            ref={textareaRef}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder="Ask about the script or documents..."
            rows={2}
            className="flex-1 text-sm resize-none bg-[var(--bg)] border border-[var(--border)] p-2"
            disabled={streaming}
          />
          <button
            onClick={sendMessage}
            disabled={streaming || !input.trim()}
            className="self-end text-[10px] uppercase tracking-wider px-4 py-2 border border-[var(--green)] text-[var(--green)] hover:bg-[var(--green)] hover:text-[var(--bg)] disabled:opacity-30 transition-colors"
          >
            {streaming ? "..." : "Send"}
          </button>
        </div>
      </div>
    </div>
  );
}

import { useState, useRef, useEffect, useCallback } from "react";
import { MessageCircle, X, Send, Bot, Loader2, RotateCcw } from "lucide-react";

interface Message {
  role: "user" | "assistant";
  content: string;
}

const STORAGE_KEY = "whiterok-chat-messages";
const INITIAL_MESSAGE: Message = {
  role: "assistant",
  content: "Hi! I'm the Whiterok AI assistant. I have access to real-time data about the bot's performance, current liquidations, and trading activity. Ask me anything about how the bot works, current stats, or market conditions!"
};

// Load messages from localStorage
function loadMessages(): Message[] {
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    if (stored) {
      const parsed = JSON.parse(stored);
      if (Array.isArray(parsed) && parsed.length > 0) {
        return parsed;
      }
    }
  } catch (e) {
    console.error("Failed to load chat messages:", e);
  }
  return [INITIAL_MESSAGE];
}

// Save messages to localStorage
function saveMessages(messages: Message[]) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(messages));
  } catch (e) {
    console.error("Failed to save chat messages:", e);
  }
}

export function AIChatbot() {
  const [isOpen, setIsOpen] = useState(false);
  const [messages, setMessages] = useState<Message[]>(loadMessages);
  const [input, setInput] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  // Save messages whenever they change
  useEffect(() => {
    saveMessages(messages);
  }, [messages]);

  // Clear conversation and start fresh
  const clearConversation = useCallback(() => {
    setMessages([INITIAL_MESSAGE]);
    localStorage.removeItem(STORAGE_KEY);
  }, []);

  const scrollToBottom = () => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  };

  useEffect(() => {
    scrollToBottom();
  }, [messages]);

  useEffect(() => {
    if (isOpen) {
      inputRef.current?.focus();
    }
  }, [isOpen]);

  const handleSend = async () => {
    if (!input.trim() || isLoading) return;

    const userMessage = input.trim();
    setInput("");

    // Add user message
    const newMessages: Message[] = [...messages, { role: "user", content: userMessage }];
    setMessages(newMessages);
    setIsLoading(true);

    try {
      // Call the AI chat API
      const response = await fetch("/api/chat", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          messages: newMessages.map(m => ({
            role: m.role,
            content: m.content
          }))
        }),
      });

      if (!response.ok) {
        throw new Error("Failed to get response");
      }

      const data = await response.json();
      setMessages(prev => [...prev, { role: "assistant", content: data.response }]);
    } catch (error) {
      console.error("Chat error:", error);
      setMessages(prev => [...prev, {
        role: "assistant",
        content: "I'm sorry, I encountered an error. Please try again."
      }]);
    } finally {
      setIsLoading(false);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      handleSend();
    }
  };

  // Format message content with markdown-like styling
  const formatMessage = (content: string) => {
    // Split into paragraphs
    const paragraphs = content.split('\n\n');

    return paragraphs.map((para, i) => {
      // Check for bullet points
      if (para.includes('\n-') || para.includes('\n•') || para.startsWith('-') || para.startsWith('•')) {
        const lines = para.split('\n');
        return (
          <div key={i} className="my-2">
            {lines.map((line, j) => {
              const isBullet = line.startsWith('-') || line.startsWith('•');
              if (isBullet) {
                return <div key={j} className="ml-2 flex gap-2"><span>•</span><span>{line.slice(1).trim()}</span></div>;
              }
              return <div key={j}>{line}</div>;
            })}
          </div>
        );
      }

      // Check for numbered lists
      if (para.match(/^\d+\./m)) {
        const lines = para.split('\n');
        return (
          <div key={i} className="my-2">
            {lines.map((line, j) => (
              <div key={j} className="ml-2">{line}</div>
            ))}
          </div>
        );
      }

      // Bold text with **
      const boldFormatted = para.replace(/\*\*(.*?)\*\*/g, '<strong>$1</strong>');

      // Regular paragraph
      return (
        <p
          key={i}
          className="my-1"
          dangerouslySetInnerHTML={{ __html: boldFormatted }}
        />
      );
    });
  };

  return (
    <>
      {/* Chat Button */}
      <button
        onClick={() => setIsOpen(true)}
        className={`fixed bottom-20 right-4 md:bottom-6 md:right-6 p-3 md:p-4 rounded-full bg-zinc-800 hover:bg-zinc-700 border border-zinc-700 shadow-lg transition-all duration-200 z-50 ${isOpen ? 'hidden' : ''}`}
        title="Chat with AI Assistant"
      >
        <MessageCircle className="w-5 h-5 md:w-6 md:h-6 text-zinc-300" />
      </button>

      {/* Chat Window */}
      {isOpen && (
        <div className="fixed inset-0 md:inset-auto md:bottom-6 md:right-6 md:w-[420px] md:h-[550px] bg-zinc-900 md:border md:border-zinc-700 md:rounded-2xl shadow-2xl flex flex-col z-50 overflow-hidden">
          {/* Header */}
          <div className="flex items-center justify-between px-4 py-3 border-b border-zinc-700 bg-zinc-800/50 safe-area-top">
            <div className="flex items-center gap-2">
              <Bot className="w-5 h-5 text-zinc-400" />
              <div>
                <span className="font-medium text-zinc-200">Whiterok Assistant</span>
                <span className="ml-2 text-xs text-emerald-500">● Live</span>
              </div>
            </div>
            <div className="flex items-center gap-1">
              <button
                onClick={clearConversation}
                className="p-2 hover:bg-zinc-700 rounded transition-colors"
                title="New conversation"
              >
                <RotateCcw className="w-4 h-4 text-zinc-400" />
              </button>
              <button
                onClick={() => setIsOpen(false)}
                className="p-2 hover:bg-zinc-700 rounded transition-colors"
                title="Close"
              >
                <X className="w-5 h-5 text-zinc-400" />
              </button>
            </div>
          </div>

          {/* Messages */}
          <div className="flex-1 overflow-y-auto p-4 space-y-4">
            {messages.map((message, index) => (
              <div
                key={index}
                className={`flex ${message.role === "user" ? "justify-end" : "justify-start"}`}
              >
                <div
                  className={`max-w-[85%] px-4 py-2.5 rounded-2xl text-sm ${
                    message.role === "user"
                      ? "bg-zinc-700 text-zinc-100 rounded-br-md"
                      : "bg-zinc-800 text-zinc-300 rounded-bl-md"
                  }`}
                >
                  {message.role === "assistant" ? (
                    <div className="space-y-1">{formatMessage(message.content)}</div>
                  ) : (
                    message.content
                  )}
                </div>
              </div>
            ))}
            {isLoading && (
              <div className="flex justify-start">
                <div className="bg-zinc-800 text-zinc-400 px-4 py-3 rounded-2xl rounded-bl-md">
                  <Loader2 className="w-5 h-5 animate-spin" />
                </div>
              </div>
            )}
            <div ref={messagesEndRef} />
          </div>

          {/* Suggested Questions */}
          {messages.length === 1 && (
            <div className="px-4 pb-2">
              <div className="flex flex-wrap gap-2">
                {[
                  "What's the current performance?",
                  "How many liquidations today?",
                  "What strategies are active?",
                  "How does the bot work?"
                ].map((q, i) => (
                  <button
                    key={i}
                    onClick={() => {
                      setInput(q);
                      setTimeout(() => handleSend(), 100);
                    }}
                    className="text-xs px-3 py-1.5 bg-zinc-800 hover:bg-zinc-700 text-zinc-400 rounded-full transition-colors"
                  >
                    {q}
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Input */}
          <div className="p-3 pb-safe border-t border-zinc-700 bg-zinc-800/30">
            <div className="flex items-center gap-2">
              <input
                ref={inputRef}
                type="text"
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={handleKeyDown}
                placeholder="Ask about performance, strategies..."
                className="flex-1 bg-zinc-800 border border-zinc-700 rounded-xl px-4 py-2.5 text-sm text-zinc-100 placeholder-zinc-500 focus:outline-none focus:border-zinc-600"
                disabled={isLoading}
              />
              <button
                onClick={handleSend}
                disabled={!input.trim() || isLoading}
                className="p-2.5 bg-zinc-700 hover:bg-zinc-600 disabled:opacity-50 disabled:cursor-not-allowed rounded-xl transition-colors flex-shrink-0"
              >
                {isLoading ? (
                  <Loader2 className="w-4 h-4 text-zinc-300 animate-spin" />
                ) : (
                  <Send className="w-4 h-4 text-zinc-300" />
                )}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

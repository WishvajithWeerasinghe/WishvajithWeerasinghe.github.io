import heroPhoto from "../assets/my image.jpg";
import heroCutout from "../assets/my image bg.png";
import heroBackground from "../assets/background.jpg";

// Start here when making the portfolio your own.
// Empty contact links stay hidden until you add your real URLs.
export const site = {
  name: "Wishvajith Weerasinghe",
  initials: "WW",
  role: "university student",
  intro:
    "I build web apps and AI tools, and I like turning rough ideas into things people can actually use.",
  about:
    "This is my little corner of the internet. A collection of things I’m building, ideas I’m exploring, and what I’m learning along the way.",
  availability: "",
  // Add an email address to enable the email and copy buttons.
  email: "manuwishvase@gmail.com",
  github: "",
  linkedin: "https://www.linkedin.com/in/wishvajith-weerasingha/",
};

// Hero: the photo sits in the lit panel; "my image bg.png" (same photo, background removed)
// is laid over the big teal word so the word passes behind your head.
// If you replace the photo, regenerate the cut-out to match.
export const hero = {
  // The big teal word behind the portrait.
  headline: "Developer",
  photo: heroPhoto,
  cutout: heroCutout,
  background: heroBackground,
  photoAlt: "Portrait of Wishvajith at a café table, holding a cup of coffee and looking to the side.",
};

export const navigation = [
  { label: "Home", href: "#home" },
  { label: "Projects", href: "#projects" },
  { label: "Experience", href: "experience/" },
  { label: "Achievements", href: "#achievements" },
  { label: "Connect", href: "#connect" },
];

// Projects, Explore cards and Achievements live in src/content/ (one Markdown file each).

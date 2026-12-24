import Notification from "../models/notification.js";

const getNotifications = async (req, res) => {
  try {
    // plain array (no envelope) — the bell feed renders the rows directly
    const notifications = await Notification.find({
      recipient: req.user._id,
    })
      .populate("actor", "name profilePicture")
      .sort({ createdAt: -1 })
      .limit(50);

    return res.status(200).json(notifications);
  } catch {
    return res.status(500).json({ message: "Internal server error" });
  }
};

const getUnreadCount = async (req, res) => {
  try {
    const count = await Notification.countDocuments({
      recipient: req.user._id,
      isRead: false,
    });

    return res.status(200).json({ count });
  } catch {
    return res.status(500).json({ message: "Internal server error" });
  }
};

const markNotificationRead = async (req, res) => {
  try {
    const { id } = req.params;

    // the recipient filter doubles as the owner check: another user's
    // notification matches nothing and falls into the same 404 as an
    // unknown id (no existence leak)
    const notification = await Notification.findOneAndUpdate(
      { _id: id, recipient: req.user._id },
      { isRead: true, readAt: new Date() },
      { new: true }
    );
    if (!notification) {
      return res.status(404).json({ message: "Notification not found" });
    }

    return res.status(200).json(notification);
  } catch {
    return res.status(500).json({ message: "Internal server error" });
  }
};

const markAllNotificationsRead = async (req, res) => {
  try {
    // only unread rows are updated, so an already-read row keeps its
    // original readAt instead of being clobbered
    await Notification.updateMany(
      { recipient: req.user._id, isRead: false },
      { isRead: true, readAt: new Date() }
    );

    return res.status(200).json({
      message: "All notifications marked as read",
    });
  } catch {
    return res.status(500).json({ message: "Internal server error" });
  }
};

export {
  getNotifications,
  getUnreadCount,
  markNotificationRead,
  markAllNotificationsRead,
};
